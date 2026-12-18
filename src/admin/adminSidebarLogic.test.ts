// Rodar: node --test src/admin/adminSidebarLogic.test.ts
import assert from "node:assert/strict";
import { test } from "node:test";
import { buildSidebarGroups } from "./adminSidebarLogic.ts";

const tabs = [
  { id: "visao", label: "Visão geral" },
  { id: "cozinha", label: "Cozinha e pedido manual" },
  { id: "backup", label: "Backup" },
  { id: "importar", label: "Importar" },
];
const developerTabIds = ["backup", "importar"];
const ids = (items: { id: string }[]) => items.map((item) => item.id);

test("desenvolvedor vê tudo, na ordem, com Backup e Importar no grupo dele", () => {
  const groups = buildSidebarGroups(tabs, { isDeveloper: true, developerTabIds, backupOverdue: false });
  assert.deepEqual(ids(groups.main), ["visao", "cozinha"]);
  assert.deepEqual(ids(groups.developer), ["backup", "importar"]);
  assert.equal(groups.developer[0].label, "Backup");
});

test("quem não é desenvolvedor não recebe as abas de desenvolvedor", () => {
  const groups = buildSidebarGroups(tabs, { isDeveloper: false, developerTabIds, backupOverdue: true });
  assert.deepEqual(ids(groups.main), ["visao", "cozinha"]);
  assert.deepEqual(groups.developer, []);
});

test("Backup atrasado ganha a marca, só nele", () => {
  const groups = buildSidebarGroups(tabs, { isDeveloper: true, developerTabIds, backupOverdue: true });
  assert.deepEqual(groups.developer.map((item) => item.label), ["Backup ⚠️", "Importar"]);
  assert.equal(groups.main[0].label, "Visão geral");
});

test("Cozinha restrita ao desenvolvedor (chave desligada) some pra equipe", () => {
  const restricted = [...developerTabIds, "cozinha"];
  assert.deepEqual(ids(buildSidebarGroups(tabs, { isDeveloper: false, developerTabIds: restricted, backupOverdue: false }).main), ["visao"]);
  assert.deepEqual(ids(buildSidebarGroups(tabs, { isDeveloper: true, developerTabIds: restricted, backupOverdue: false }).developer), ["cozinha", "backup", "importar"]);
});
