; Kamand 6.2.5: installing must never downgrade a core the user
; already updated in-app (e.g. yt-dlp newer than the bundled pin).
; customInit preserves the existing vendor folder before extraction;
; customInstall restores any preserved engine newer than bundled.
!macro customInit
  IfFileExists "$INSTDIR\resources\vendor\vendor-manifest.json" 0 kamand_no_preserve
    RMDir /r "$TEMP\kamand-vendor-preserve"
    ExecWait 'xcopy "$INSTDIR\resources\vendor" "$TEMP\kamand-vendor-preserve" /E /I /Y /Q'
  kamand_no_preserve:
!macroend

!macro customInstall
  IfFileExists "$TEMP\kamand-vendor-preserve\vendor-manifest.json" 0 kamand_no_restore
    ExecWait 'powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$INSTDIR\resources\preserve-cores.ps1" -OldVendor "$TEMP\kamand-vendor-preserve" -NewVendor "$INSTDIR\resources\vendor"'
    RMDir /r "$TEMP\kamand-vendor-preserve"
  kamand_no_restore:
!macroend
