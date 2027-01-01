!ifndef WWBOX_USER_DATA_PATH
  !define WWBOX_USER_DATA_PATH "$LOCALAPPDATA\WwBoxData"
!endif

!ifndef WWBOX_CLEANUP_TEST
  !include "${__FILEDIR__}\display-name.nsh"
!endif

LangString WwBoxCleanupError 1033 "Some user data could not be deleted. Close programs using this folder and remove it manually: ${WWBOX_USER_DATA_PATH}"
LangString WwBoxCleanupError 2052 "部分用户数据未能删除，请关闭占用程序后手动清理：${WWBOX_USER_DATA_PATH}"
LangString WwBoxCleanupError 1028 "部分使用者資料未能刪除，請關閉占用程式後手動清理：${WWBOX_USER_DATA_PATH}"
LangString WwBoxCleanupError 1041 "一部のユーザーデータを削除できませんでした。このフォルダーを使用中のプログラムを閉じ、手動で削除してください：${WWBOX_USER_DATA_PATH}"
LangString WwBoxCleanupError 1042 "일부 사용자 데이터를 삭제하지 못했습니다. 이 폴더를 사용하는 프로그램을 닫고 수동으로 삭제하세요: ${WWBOX_USER_DATA_PATH}"
LangString WwBoxCleanupError 1031 "Einige Benutzerdaten konnten nicht gelöscht werden. Schließen Sie Programme, die diesen Ordner verwenden, und löschen Sie ihn manuell: ${WWBOX_USER_DATA_PATH}"
LangString WwBoxCleanupError 1034 "No se pudieron eliminar algunos datos de usuario. Cierra los programas que usan esta carpeta y elimínala manualmente: ${WWBOX_USER_DATA_PATH}"
LangString WwBoxCleanupError 1036 "Certaines données utilisateur n’ont pas pu être supprimées. Fermez les programmes utilisant ce dossier et supprimez-le manuellement : ${WWBOX_USER_DATA_PATH}"
LangString WwBoxCleanupError 2070 "Não foi possível eliminar alguns dados do utilizador. Feche os programas que utilizam esta pasta e elimine-a manualmente: ${WWBOX_USER_DATA_PATH}"
LangString WwBoxCleanupError 1054 "ไม่สามารถลบข้อมูลผู้ใช้บางส่วนได้ โปรดปิดโปรแกรมที่ใช้โฟลเดอร์นี้แล้วลบด้วยตนเอง: ${WWBOX_USER_DATA_PATH}"

Var WwBoxCleanupFailed

; Legacy data may contain junctions to the original game. Never recurse into reparse points.
Function un.RemoveWwBoxDataDirectory
  Exch $0
  Push $1
  Push $2
  Push $3
  System::Call 'kernel32::GetFileAttributesW(w r0) i.r3'
  ${If} $3 = -1
    Goto done
  ${EndIf}
  IntOp $2 $3 & 0x10
  ${If} $2 = 0
    ClearErrors
    Delete "$0"
  ${Else}
    IntOp $2 $3 & 0x400
    ${If} $2 = 0
      FindFirst $1 $2 "$0\*.*"
      ${DoWhile} $2 != ""
        ${If} $2 != "."
        ${AndIf} $2 != ".."
          Push "$0\$2"
          Call un.RemoveWwBoxDataDirectory
        ${EndIf}
        FindNext $1 $2
      ${Loop}
      FindClose $1
    ${EndIf}
    ClearErrors
    RMDir "$0"
  ${EndIf}
  ${If} ${Errors}
    StrCpy $WwBoxCleanupFailed 1
  ${EndIf}
  done:
  Pop $3
  Pop $2
  Pop $1
  Pop $0
FunctionEnd

!macro NSIS_HOOK_POSTUNINSTALL
  !ifmacrodef WwBoxRemoveLocalizedShortcuts
    !insertmacro WwBoxRemoveLocalizedShortcuts
  !endif
  ${If} $DeleteAppDataCheckboxState = 1
  ${AndIf} $UpdateMode <> 1
    SetShellVarContext current
    StrCpy $WwBoxCleanupFailed 0
    Push "${WWBOX_USER_DATA_PATH}"
    Call un.RemoveWwBoxDataDirectory
    ${If} $WwBoxCleanupFailed = 1
      MessageBox MB_OK|MB_ICONEXCLAMATION "$(WwBoxCleanupError)" /SD IDOK
      SetErrorLevel 1
    ${EndIf}
  ${EndIf}
!macroend
