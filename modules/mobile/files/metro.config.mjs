import { getDefaultConfig } from "expo/metro-config";
import { withNativewind } from "nativewind/metro";

export default withNativewind(getDefaultConfig(import.meta.dirname));
