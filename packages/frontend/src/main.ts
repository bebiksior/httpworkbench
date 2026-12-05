import { createApp } from "vue";
import "./style.css";
import "primeicons/primeicons.css";
import { definePreset } from "@primeuix/themes";
import Aura from "@primeuix/themes/aura";
import { VueQueryPlugin } from "@tanstack/vue-query";
import { createPinia } from "pinia";
import PrimeVue from "primevue/config";
import ConfirmationService from "primevue/confirmationservice";
import ToastService from "primevue/toastservice";
import Tooltip from "primevue/tooltip";
import App from "./App.vue";
import router from "./router";

try {
  const storage = window.localStorage;
  for (const key of [
    "httpworkbench_openrouter_key",
    "httpworkbench.ai.enabled",
    "httpworkbench.ai.openai_key",
    "httpworkbench.ai.anthropic_key",
    "httpworkbench.ai.chatgpt_subscription",
    "httpworkbench.ai.xai_subscription",
  ]) {
    storage.removeItem(key);
  }
} catch {
  // The app can start when browser storage is unavailable.
}

const Noir = definePreset(Aura, {
  semantic: {
    primary: {
      50: "{zinc.50}",
      100: "{zinc.100}",
      200: "{zinc.200}",
      300: "{zinc.300}",
      400: "{zinc.400}",
      500: "{zinc.500}",
      600: "{zinc.600}",
      700: "{zinc.700}",
      800: "{zinc.800}",
      900: "{zinc.900}",
      950: "{zinc.950}",
    },
    colorScheme: {
      light: {
        primary: {
          color: "{zinc.950}",
          inverseColor: "{zinc.50}",
          hoverColor: "{zinc.900}",
          activeColor: "{zinc.800}",
        },
        highlight: {
          background: "rgba(0, 0, 0, .1)",
          focusBackground: "rgba(0, 0, 0, .16)",
          color: "rgba(0, 0, 0, .87)",
          focusColor: "rgba(0, 0, 0, .87)",
        },
      },
      dark: {
        primary: {
          color: "{zinc.50}",
          inverseColor: "{zinc.950}",
          hoverColor: "{zinc.100}",
          activeColor: "{zinc.200}",
        },
        highlight: {
          background: "rgba(250, 250, 250, .16)",
          focusBackground: "rgba(250, 250, 250, .24)",
          color: "rgba(255,255,255,.87)",
          focusColor: "rgba(255,255,255,.87)",
        },
      },
    },
  },
});

const pinia = createPinia();
const app = createApp(App);

app.use(pinia);
app.use(router);
app.use(VueQueryPlugin);
app.use(PrimeVue, {
  theme: {
    preset: Noir,
    options: {
      darkModeSelector: ".darkmode",
      // PrimeVue prepends this layer-order declaration to <head>, so Tailwind's
      // components and utilities layers come after primevue and win.
      cssLayer: { name: "primevue", order: "theme, base, primevue" },
    },
  },
});
app.use(ConfirmationService);
app.use(ToastService);
app.directive("tooltip", Tooltip);
app.mount("#app");
