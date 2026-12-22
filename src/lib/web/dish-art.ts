// Illustration family selection for the original DishArt SVGs.
// This is a purely decorative mapping from a dish name to an illustration
// family. It must never be used to infer allergens, diet, availability or
// ingredients. Safety always comes from the structured server fields.

export type DishFamily =
  | "dosa"
  | "rice"
  | "roll"
  | "pizza"
  | "curry"
  | "noodles"
  | "sweets"
  | "drinks"
  | "fallback";

const FAMILY_PATTERNS: { family: DishFamily; pattern: RegExp }[] = [
  { family: "dosa", pattern: /\b(dosa|dose|idli|uttapam|uttapa|appam|vada|sambar|medu)\b/i },
  { family: "roll", pattern: /\b(roll|wrap|burrito|shawarma|frankie|kathi)\b/i },
  { family: "pizza", pattern: /\b(pizza|pasta|spaghetti|lasagna|penne|margherita)\b/i },
  { family: "noodles", pattern: /\b(noodle|noodles|chowmein|chow mein|hakka|manchurian|ramen|fried rice)\b/i },
  { family: "sweets", pattern: /\b(gulab|jamun|jalebi|rasmalai|rasgulla|halwa|kheer|ladoo|laddu|brownie|cake|ice cream|kulfi|sweet)\b/i },
  { family: "drinks", pattern: /\b(tea|chai|coffee|lassi|juice|shake|soda|buttermilk|chaas|lemonade|mocktail|smoothie|milk)\b/i },
  { family: "curry", pattern: /\b(curry|masala|butter chicken|paneer|dal|daal|palak|kofta|korma|tikka|kadai|rogan|saag|bhaji|gravy|chettinad|kolhapuri)\b/i },
  { family: "rice", pattern: /\b(biryani|biriyani|rice|pulao|pulav|risotto|fried|thali|meal|bowl|lemon rice|curd rice)\b/i },
];

export function dishFamily(name: string): DishFamily {
  const text = name.trim();
  if (text.length === 0) return "fallback";
  for (const entry of FAMILY_PATTERNS) {
    if (entry.pattern.test(text)) return entry.family;
  }
  return "fallback";
}

export const DISH_FAMILY_LABELS: Record<DishFamily, string> = {
  dosa: "Dosa and South Indian plate",
  rice: "Rice bowl",
  roll: "Roll and wrap",
  pizza: "Pizza and pasta",
  curry: "Curry bowl",
  noodles: "Noodle bowl",
  sweets: "Sweets",
  drinks: "Drink",
  fallback: "Covered dish",
};
