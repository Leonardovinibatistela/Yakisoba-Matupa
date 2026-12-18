// Menu lateral do painel: quais abas aparecem e em que grupo. Lógica pura, sem tela (testada em adminSidebarLogic.test.ts).

export type SidebarItem<Id extends string = string> = { id: Id; label: string };
export type SidebarGroups<Id extends string = string> = { main: SidebarItem<Id>[]; developer: SidebarItem<Id>[] };

/** Mesma regra da barra de abas: aba de desenvolvedor só aparece pro desenvolvedor; Backup atrasado ganha o ⚠️. */
export function buildSidebarGroups<Id extends string>(
  tabs: readonly SidebarItem<Id>[],
  { isDeveloper, developerTabIds, backupOverdue }: { isDeveloper: boolean; developerTabIds: readonly Id[]; backupOverdue: boolean },
): SidebarGroups<Id> {
  const groups: SidebarGroups<Id> = { main: [], developer: [] };
  for (const { id, label } of tabs) {
    const item = { id, label: id === "backup" && backupOverdue ? "Backup ⚠️" : label };
    if (!developerTabIds.includes(id)) groups.main.push(item);
    else if (isDeveloper) groups.developer.push(item);
  }
  return groups;
}
