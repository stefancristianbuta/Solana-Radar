function withRef(url: string, key: string): string {
  const ref = process.env[key];
  if (!ref) return url;
  const join = url.includes("?") ? "&" : "?";
  return `${url}${join}ref=${encodeURIComponent(ref)}`;
}

export function buyLinks(mint: string): { label: string; href: string }[] {
  return [
    { label: "Jupiter", href: withRef(`https://jup.ag/swap/SOL-${mint}`, "JUPITER_REFERRAL") },
    { label: "Axiom", href: withRef(`https://axiom.trade/t/${mint}`, "AXIOM_REFERRAL") },
    { label: "Photon", href: withRef(`https://photon-sol.tinyastro.io/en/lp/${mint}`, "PHOTON_REFERRAL") },
    { label: "GMGN", href: withRef(`https://gmgn.ai/sol/token/${mint}`, "GMGN_REFERRAL") },
  ];
}
