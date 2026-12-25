; Part of the Windows uninstaller. La Forge takes laforge:// links when it
; starts (main.js), and nothing else gives them back. An update runs this
; too, and keeps them.
!macro customUnInstall
  ${ifNot} ${isUpdated}
    DeleteRegKey HKCU "Software\Classes\laforge"
  ${endIf}
!macroend
