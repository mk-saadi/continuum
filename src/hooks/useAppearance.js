import { useSyncExternalStore } from "react";
import { DEFAULT_APPEARANCE, getAppearance, setAppearance, subscribeAppearance } from "../lib/appearance.mjs";

export default function useAppearance() {
	return [useSyncExternalStore(subscribeAppearance, getAppearance, () => DEFAULT_APPEARANCE), setAppearance];
}
