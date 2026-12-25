// O que ficou no carrinho mas não pode mais ser vendido: esgotado, excluído do site ou combo que não é de hoje.
// Ids do carrinho: "<item>", "<item>#<unidade>" e "<prato>::<adicional>" (o adicional sai junto com o prato).

export type AvailabilityRules = {
  hidden: ReadonlySet<string>;
  soldOut: ReadonlySet<string>;
  /** Dias da semana (0 = domingo) de cada combo do dia, pelo id. Combo que ainda não carregou não entra na conta. */
  comboDays: ReadonlyMap<string, readonly number[]>;
  /** Dias cujo combo ainda vale agora (antes das 2h, o de ontem também). */
  validDays: readonly number[];
};

/** Adicional cujo prato saiu da lista (item apagado de vez no painel) não entra no pedido sozinho. */
export const keepAddonsWithDish = <T extends { id: string; parentId?: string }>(lines: T[]): T[] =>
  lines.filter((line) => !line.parentId || lines.some((dish) => dish.id === line.parentId));

export function unavailableCartIds(ids: readonly string[], rules: AvailabilityRules): string[] {
  const blocked = (itemId: string) => {
    const days = rules.comboDays.get(itemId);
    return rules.hidden.has(itemId) || rules.soldOut.has(itemId) || (days !== undefined && !days.some((day) => rules.validDays.includes(day)));
  };
  return ids.filter((id) => {
    const [dish, addon] = id.split("::");
    return blocked(dish.split("#")[0]) || (addon !== undefined && blocked(addon));
  });
}
