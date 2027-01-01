; FREQ Windows NSIS Installer Hooks (Tauri v2)
; Provides clean, branded installation status messages during setup and upgrades.

!macro NSIS_HOOK_PREINSTALL
  DetailPrint "Preparing FREQ Desktop Audio Engine..."
!macroend

!macro NSIS_HOOK_POSTINSTALL
  DetailPrint "Configuring FREQ shortcuts & desktop integration..."
  DetailPrint "FREQ installation complete — enjoy your music!"
!macroend

!macro NSIS_HOOK_PREUNINSTALL
  DetailPrint "Preparing to remove FREQ Desktop..."
!macroend

!macro NSIS_HOOK_POSTUNINSTALL
  DetailPrint "FREQ has been cleanly removed."
!macroend
