export const AVATARS = [
  { id: "nova", name: "Nova", icon: "NO", color: "#a88bff", deep: "#3c2f73" },
  { id: "leaf", name: "Feuille", icon: "FE", color: "#42d6a0", deep: "#12503f" },
  { id: "ember", name: "Braise", icon: "BR", color: "#ff617c", deep: "#6c1c31" },
  { id: "wave", name: "Vague", icon: "VA", color: "#55aaff", deep: "#1c3f7a" },
  { id: "dune", name: "Dune", icon: "DU", color: "#ffbd58", deep: "#7a4a16" },
  { id: "bloom", name: "Fleur", icon: "FL", color: "#ff83bb", deep: "#732249" },
  { id: "tide", name: "Marée", icon: "MA", color: "#42d9d0", deep: "#124f4a" },
  { id: "storm", name: "Orage", icon: "OR", color: "#637dff", deep: "#25297a" },
  { id: "forge", name: "Forge", icon: "FO", color: "#e99565", deep: "#6b3618" },
  { id: "grove", name: "Bosquet", icon: "BO", color: "#81d96d", deep: "#2f5a1f" },
  { id: "prism", name: "Prisme", icon: "PR", color: "#c08aff", deep: "#492876" },
  { id: "reef", name: "Récif", icon: "RE", color: "#ff866f", deep: "#7a2c22" },
  { id: "frost", name: "Givre", icon: "GI", color: "#82d7ff", deep: "#1f4d69" },
  { id: "aurum", name: "Aurum", icon: "AU", color: "#f3cf61", deep: "#7a5a12" },
  { id: "orbit", name: "Orbite", icon: "OB", color: "#fa71dc", deep: "#6e2263" },
  { id: "comet", name: "Comète", icon: "CO", color: "#858cff", deep: "#2a2d73" },
];

export const DEFAULT_AVATAR_ID = "";
export const AVATAR_IDS = new Set(AVATARS.map((avatar) => avatar.id));

export function getAvatar(id) {
  return AVATARS.find((avatar) => avatar.id === id) || null;
}
