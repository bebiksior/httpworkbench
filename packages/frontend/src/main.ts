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

export const Noir = definePreset(Aura, {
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
      // PrimeVue declares this order before Tailwind's stylesheet loads, so
      // Tailwind's components and utilities layers come after it and win.
      cssLayer: { name: "primevue", order: "theme, base, primevue" },
    },
  },
});
app.use(ConfirmationService);
// Every confirmation guards something destructive, so Enter must not accept it.
const confirmation = app.config.globalProperties.$confirm;
const requireConfirmation = confirmation.require;
confirmation.require = (options) =>
  requireConfirmation({ defaultFocus: "reject", ...options });
app.use(ToastService);
app.directive("tooltip", Tooltip);
app.mount("#app");
