import { useLocalSearchParams } from "expo-router";
import { WebPage } from "@mobile/components/web-page";

/**
 * `apps/app` inside the mobile app, at `/web`. `path` picks the page, such as
 * `router.push({ pathname: "/web", params: { path: "/orders" } })`.
 */
export default function Web() {
  const { path } = useLocalSearchParams<{ path?: string | string[] }>();
  // A link that names `path` twice gives a list.
  return <WebPage path={Array.isArray(path) ? path[0] : path} />;
}
