import React from "react";
import PreviewHost from "./components/chat/PreviewHost.jsx";
import { applyTheme } from "./lib/themes.mjs";
import { initializeTabMotion } from "./lib/tabMotion.mjs";
import { initializeAppearance } from "./lib/appearance.mjs";
import ReactDOM from "react-dom/client";
const desktopMascot = new URLSearchParams(window.location.search).get('desktopMascot') === '1';
const Root = React.lazy(() => desktopMascot ? import('./components/mascot/DesktopMascot.jsx') : import('./App.jsx'));
import "./index.css";
import "./styles/shared-ui.css";
import "./styles/appearance.css";
import "./components/memoryPalace.css";
import "@fontsource-variable/inter";
import "@fontsource-variable/jetbrains-mono";
import { ToastProvider } from "react-toast-master";
import "react-toast-master/dist/style.css";
import "./styles/skeu-kit.css";
import "./styles/skeu.css";
import "./styles/skeu-surfaces.css";
import "./styles/skeu-buttons.css";
import "./styles/skeu-chat.css";
import "./styles/neumorphism.css";
import "./styles/tab-motion.css";
import "./styles/skeu-form-controls.css";

initializeAppearance();
if (!desktopMascot) initializeTabMotion();
try { applyTheme(document.documentElement, localStorage.getItem("theme") || "dark"); }
catch { applyTheme(document.documentElement, "dark"); }

ReactDOM.createRoot(document.getElementById("root")).render(
	<React.StrictMode>
		<ToastProvider>
			<React.Suspense fallback={null}><Root /></React.Suspense>
			{!desktopMascot && <PreviewHost />}
		</ToastProvider>
	</React.StrictMode>,
);

// Dismiss the boot splash from index.html once React has painted. A short
// minimum on-screen time keeps the splash from flashing on fast starts; it is
// removable at any time by deleting the element, so a failed mount can never
// delay the app behind it. Two frames guarantee the first app paint lands
// before the fade begins.
const bootLoader = document.getElementById("boot-loader");
if (bootLoader) {
	const BOOT_LOADER_MIN_MS = 650;
	const sinceLoad = performance.now();
	const fadeOut = () => {
		bootLoader.classList.add("is-hidden");
		const remove = () => bootLoader.remove();
		bootLoader.addEventListener("transitionend", remove, { once: true });
		window.setTimeout(remove, 600);
	};
	requestAnimationFrame(() => {
		requestAnimationFrame(() => {
			window.setTimeout(fadeOut, Math.max(0, BOOT_LOADER_MIN_MS - sinceLoad));
		});
	});
}
