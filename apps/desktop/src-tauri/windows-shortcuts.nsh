; Match Tauri's Start menu policy for /NS, upgrades and removal.
!macro NSIS_HOOK_POSTINSTALL
  ${If} $NoShortcutMode <> 1
  ${AndIf} $UpdateMode <> 1
    CreateShortcut "$SMPROGRAMS\${PRODUCTNAME} - 随手记.lnk" "$INSTDIR\${MAINBINARYNAME}.exe" "--quick-capture"
  ${EndIf}
!macroend

!macro NSIS_HOOK_POSTUNINSTALL
  ${If} $UpdateMode <> 1
    !insertmacro IsShortcutTarget "$SMPROGRAMS\${PRODUCTNAME} - 随手记.lnk" "$INSTDIR\${MAINBINARYNAME}.exe"
    Pop $ShortcutTargetMatches
    ${If} $ShortcutTargetMatches = 1
      !insertmacro UnpinShortcut "$SMPROGRAMS\${PRODUCTNAME} - 随手记.lnk"
      Delete "$SMPROGRAMS\${PRODUCTNAME} - 随手记.lnk"
    ${EndIf}
  ${EndIf}
!macroend
