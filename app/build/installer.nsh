; The first beta was installed by the Go program itself, this removes its line in the list of apps.
!macro customInstall
  DeleteRegKey HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\vramap"
!macroend
