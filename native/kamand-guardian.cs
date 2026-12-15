// Kamand - aether guardian (6.2.20)
//
// Binds an Aether core process (and everything it spawns, e.g. the
// Psiphon tunnel core) to the Kamand main process lifetime with a
// Windows Job Object: JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE.
//
// Why: Aether itself exits shortly after its parent dies (measured
// 2026-12-15 on the owner's PC, ~0.5 s), but its children do not -
// a killed Kamand left psiphon-tunnel-core.exe running as an
// orphan, holding its port. The job closes that hole at the root:
// the child is created suspended, assigned to the job, then
// resumed, so there is no window where it runs outside the job.
// Every member of the job dies when the last job handle closes,
// which happens when this guardian exits for any reason - parent
// death (watched explicitly), guardian crash, or guardian kill.
//
// Usage:
//   kamand-guardian.exe --parent <pid> --cwd <dir> -- <exe> [args...]
// The child's stdout/stderr are this process's own, so the caller
// keeps reading Aether output through its pipes unchanged. The
// guardian exits with the child's exit code when the child ends
// first; when the parent ends first it terminates the child and
// exits 1 (the job then kills any grandchildren).
//
// SPDX-License-Identifier: GPL-3.0-only
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;

internal static class KamandGuardian
{
    private const uint JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE = 0x00002000;
    private const int JobObjectExtendedLimitInformation = 9;
    private const uint CREATE_SUSPENDED = 0x00000004;
    private const uint CREATE_NO_WINDOW = 0x08000000;
    private const uint STARTF_USESTDHANDLES = 0x00000100;
    private const uint SYNCHRONIZE = 0x00100000;
    private const uint INFINITE = 0xFFFFFFFF;
    private const uint WAIT_OBJECT_0 = 0x00000000;
    private const uint WAIT_TIMEOUT = 0x00000102;
    private const int STD_INPUT_HANDLE = -10;
    private const int STD_OUTPUT_HANDLE = -11;
    private const int STD_ERROR_HANDLE = -12;
    private const uint HANDLE_FLAG_INHERIT = 0x00000001;

    [StructLayout(LayoutKind.Sequential)]
    private struct JOBOBJECT_BASIC_LIMIT_INFORMATION
    {
        public long PerProcessUserTimeLimit;
        public long PerJobUserTimeLimit;
        public uint LimitFlags;
        public UIntPtr MinimumWorkingSetSize;
        public UIntPtr MaximumWorkingSetSize;
        public uint ActiveProcessLimit;
        public UIntPtr Affinity;
        public uint PriorityClass;
        public uint SchedulingClass;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct IO_COUNTERS
    {
        public ulong ReadOperationCount;
        public ulong WriteOperationCount;
        public ulong OtherOperationCount;
        public ulong ReadTransferCount;
        public ulong WriteTransferCount;
        public ulong OtherTransferCount;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct JOBOBJECT_EXTENDED_LIMIT_INFORMATION
    {
        public JOBOBJECT_BASIC_LIMIT_INFORMATION BasicLimitInformation;
        public IO_COUNTERS IoInfo;
        public UIntPtr ProcessMemoryLimit;
        public UIntPtr JobMemoryLimit;
        public UIntPtr PeakProcessMemoryUsed;
        public UIntPtr PeakJobMemoryUsed;
    }

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    private struct STARTUPINFO
    {
        public int cb;
        public string lpReserved;
        public string lpDesktop;
        public string lpTitle;
        public int dwX;
        public int dwY;
        public int dwXSize;
        public int dwYSize;
        public int dwXCountChars;
        public int dwYCountChars;
        public int dwFillAttribute;
        public uint dwFlags;
        public short wShowWindow;
        public short cbReserved2;
        public IntPtr lpReserved2;
        public IntPtr hStdInput;
        public IntPtr hStdOutput;
        public IntPtr hStdError;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct PROCESS_INFORMATION
    {
        public IntPtr hProcess;
        public IntPtr hThread;
        public int dwProcessId;
        public int dwThreadId;
    }

    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern IntPtr CreateJobObject(IntPtr lpJobAttributes, string lpName);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool SetInformationJobObject(
        IntPtr hJob, int infoClass, ref JOBOBJECT_EXTENDED_LIMIT_INFORMATION info, int infoLength);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool AssignProcessToJobObject(IntPtr hJob, IntPtr hProcess);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern IntPtr OpenProcess(uint dwDesiredAccess, bool bInheritHandle, int dwProcessId);

    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern bool CreateProcess(
        string lpApplicationName, StringBuilder lpCommandLine,
        IntPtr lpProcessAttributes, IntPtr lpThreadAttributes,
        bool bInheritHandles, uint dwCreationFlags, IntPtr lpEnvironment,
        string lpCurrentDirectory, ref STARTUPINFO lpStartupInfo,
        out PROCESS_INFORMATION lpProcessInformation);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern uint ResumeThread(IntPtr hThread);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern uint WaitForSingleObject(IntPtr hHandle, uint dwMilliseconds);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern uint WaitForMultipleObjects(
        uint nCount, IntPtr[] lpHandles, bool bWaitAll, uint dwMilliseconds);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool TerminateProcess(IntPtr hProcess, uint uExitCode);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool GetExitCodeProcess(IntPtr hProcess, out uint lpExitCode);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern IntPtr GetStdHandle(int nStdHandle);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool SetHandleInformation(IntPtr hObject, uint dwMask, uint dwFlags);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool CloseHandle(IntPtr hObject);

    private static string Quote(string arg)
    {
        if (arg.Length > 0 && arg.IndexOfAny(new[] { ' ', '\t', '"' }) < 0) return arg;
        var sb = new StringBuilder();
        sb.Append('"');
        int backslashes = 0;
        foreach (char c in arg)
        {
            if (c == '\\') { backslashes++; continue; }
            if (c == '"')
            {
                sb.Append('\\', backslashes * 2 + 1);
                sb.Append('"');
            }
            else
            {
                sb.Append('\\', backslashes);
                sb.Append(c);
            }
            backslashes = 0;
        }
        sb.Append('\\', backslashes * 2);
        sb.Append('"');
        return sb.ToString();
    }

    private static int Main(string[] args)
    {
        int parentPid = 0;
        string cwd = null;
        var child = new List<string>();
        for (int i = 0; i < args.Length; i++)
        {
            if (args[i] == "--parent" && i + 1 < args.Length) parentPid = int.Parse(args[++i]);
            else if (args[i] == "--cwd" && i + 1 < args.Length) cwd = args[++i];
            else if (args[i] == "--")
            {
                for (int j = i + 1; j < args.Length; j++) child.Add(args[j]);
                break;
            }
            else
            {
                Console.Error.WriteLine("kamand-guardian: unexpected argument " + args[i]);
                return 2;
            }
        }
        if (parentPid <= 0 || child.Count == 0)
        {
            Console.Error.WriteLine("kamand-guardian: usage --parent <pid> [--cwd <dir>] -- <exe> [args...]");
            return 2;
        }

        IntPtr parent = OpenProcess(SYNCHRONIZE, false, parentPid);
        if (parent == IntPtr.Zero)
        {
            // Parent already gone: never start a core nobody owns.
            Console.Error.WriteLine("kamand-guardian: parent " + parentPid + " not found, not starting core");
            return 2;
        }
        if (WaitForSingleObject(parent, 0) == WAIT_OBJECT_0)
        {
            Console.Error.WriteLine("kamand-guardian: parent already exited, not starting core");
            return 2;
        }

        IntPtr job = CreateJobObject(IntPtr.Zero, null);
        bool jobReady = false;
        if (job != IntPtr.Zero)
        {
            var info = new JOBOBJECT_EXTENDED_LIMIT_INFORMATION();
            info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
            jobReady = SetInformationJobObject(job, JobObjectExtendedLimitInformation,
                ref info, Marshal.SizeOf(info));
            if (!jobReady)
                Console.Error.WriteLine("kamand-guardian: SetInformationJobObject failed " +
                    Marshal.GetLastWin32Error() + ", parent watch still active");
        }
        else
        {
            Console.Error.WriteLine("kamand-guardian: CreateJobObject failed " +
                Marshal.GetLastWin32Error() + ", parent watch still active");
        }

        var cmd = new StringBuilder();
        for (int i = 0; i < child.Count; i++)
        {
            if (i > 0) cmd.Append(' ');
            cmd.Append(Quote(child[i]));
        }

        var si = new STARTUPINFO();
        si.cb = Marshal.SizeOf(si);
        si.dwFlags = STARTF_USESTDHANDLES;
        si.hStdInput = GetStdHandle(STD_INPUT_HANDLE);
        si.hStdOutput = GetStdHandle(STD_OUTPUT_HANDLE);
        si.hStdError = GetStdHandle(STD_ERROR_HANDLE);
        foreach (IntPtr h in new[] { si.hStdInput, si.hStdOutput, si.hStdError })
            if (h != IntPtr.Zero && h != new IntPtr(-1))
                SetHandleInformation(h, HANDLE_FLAG_INHERIT, HANDLE_FLAG_INHERIT);

        PROCESS_INFORMATION pi;
        bool created = CreateProcess(child[0], cmd, IntPtr.Zero, IntPtr.Zero,
            true, CREATE_SUSPENDED | CREATE_NO_WINDOW, IntPtr.Zero, cwd, ref si, out pi);
        if (!created)
        {
            Console.Error.WriteLine("kamand-guardian: CreateProcess failed " +
                Marshal.GetLastWin32Error() + " for " + child[0]);
            return 2;
        }

        if (jobReady && !AssignProcessToJobObject(job, pi.hProcess))
        {
            // Nested-job or breakaway restrictions: the parent watch
            // below still terminates the core itself; only its own
            // children would rely on the core's cleanup.
            Console.Error.WriteLine("kamand-guardian: AssignProcessToJobObject failed " +
                Marshal.GetLastWin32Error() + ", parent watch still active");
        }
        ResumeThread(pi.hThread);
        CloseHandle(pi.hThread);

        uint wait = WaitForMultipleObjects(2, new[] { parent, pi.hProcess }, false, INFINITE);
        if (wait == WAIT_OBJECT_0)
        {
            // Parent died (normal quit, crash, or kill): end the core
            // now; closing the job on exit ends its whole tree.
            TerminateProcess(pi.hProcess, 1);
            WaitForSingleObject(pi.hProcess, 3000);
            return 1;
        }
        uint code;
        if (!GetExitCodeProcess(pi.hProcess, out code)) code = 1;
        return (int)code;
    }
}
