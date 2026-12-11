import Feather from "@expo/vector-icons/Feather";
import { styled } from "nativewind";

/**
 * A Feather glyph that takes its colour from a text class, such as
 * `<Icon name="bell" size={22} className="text-foreground" />`, so it follows the brand
 * tokens and dark mode like the text around it.
 */
export const Icon = styled(Feather, {
  className: { target: "style", nativeStyleMapping: { color: "color" } },
});
