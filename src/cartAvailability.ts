// O que ficou no carrinho mas não pode mais ser vendido: esgotado, excluído do site ou combo que não é de hoje.
// Ids do carrinho: "<item>", "<item>#<unidade>" e "<prato>::<adicional>" (o adicional sai junto com o prato).

export type AvailabilityRules = {
  hidden: ReadonlySet<string>;
  soldOut: ReadonlySet<string>;
  /** Dias da semana (0 = domingo) de cada combo do dia, pelo id. Combo que ainda não carregou não entra na conta. */
  comboDays: ReadonlyMap<string, readonly number[]>;
  today: number;
};

export function unavailableCartIds(ids: readonly string[], rules: AvailabilityRules): string[] {
  const blocked = (itemId: string) => rules.hidden.has(itemId) || rules.soldOut.has(itemId) || rules.comboDays.get(itemId)?.includes(rules.today) === false;
  return ids.filter((id) => {
    const [dish, addon] = id.split("::");
    return blocked(dish.split("#")[0]) || (addon !== undefined && blocked(addon));
  });
}
