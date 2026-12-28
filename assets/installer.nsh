; Always install for the current person only: no administrator password, and no question about it.
!macro customInstallMode
  StrCpy $isForceCurrentInstall "1"
!macroend

; The builder keeps a full copy of the installer for automatic updates. This app has none, so remove it.
!macro customInstall
  Delete "$LOCALAPPDATA\${APP_INSTALLER_STORE_FILE}"
  RMDir "$LOCALAPPDATA\${APP_PACKAGE_NAME}-updater"
!macroend

; Leave nothing behind: the saved name, email and folder go too, but not when a newer version is being installed.
!macro customUnInstall
  ${ifNot} ${isUpdated}
    RMDir /r "$APPDATA\${APP_PACKAGE_NAME}"
    RMDir /r "$LOCALAPPDATA\${APP_PACKAGE_NAME}-updater"
  ${endIf}
!macroend
