import type { DishSafety, FoodClassification } from "@/lib/commerce/safety";
import type { DishSource } from "./schema";

// Explicit mapping from official veg_type values to the safety module.
// Unknown values return null so they fail closed and are never assumed safe.
export function vegTypeToClassification(vegType: string): FoodClassification | null {
  switch (vegType) {
    case "veg":
      return "vegetarian";
    case "egg":
      return "egg";
    case "nonveg":
      return "nonvegetarian";
    default:
      return null;
  }
}

export function toDishSafety(dish: DishSource): DishSafety {
  return {
    id: dish.id,
    classification: vegTypeToClassification(dish.veg_type),
    jainFriendly: dish.jain_friendly,
    allergens: dish.allergens,
  };
}
