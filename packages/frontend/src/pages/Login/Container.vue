<script setup lang="ts">
import Button from "primevue/button";
import InputText from "primevue/inputtext";
import Message from "primevue/message";
import { nextTick, ref, useTemplateRef } from "vue";
import { useAuthStore } from "../../stores/auth";
import { config } from "@/config";

const authStore = useAuthStore();
const apiKey = ref("");
const username = ref("");
const password = ref("");
const showApiKeyForm = ref(false);
const apiKeyForm = useTemplateRef<HTMLFormElement>("apiKeyForm");

const handleGuestLogin = () => {
  authStore.signInAsGuest();
  window.location.href = "/";
};

const openApiKeyForm = async () => {
  authStore.clearError();
  showApiKeyForm.value = true;
  await nextTick();
  apiKeyForm.value?.querySelector("input")?.focus();
};

const handleApiKeyLogin = async () => {
  const signedIn = await authStore.signInWithApiKey(apiKey.value);
  if (signedIn) {
    window.location.href = "/";
  }
};

const handlePasswordLogin = async () => {
  const signedIn = await authStore.signInWithPassword(
    username.value,
    password.value,
  );
  if (signedIn) {
    window.location.href = "/";
  }
};
</script>

<template>
  <div class="flex min-h-dvh items-center justify-center">
    <div class="flex flex-col gap-4 items-center max-w-md">
      <Message
        v-if="authStore.error !== undefined"
        severity="error"
        :closable="false"
        class="w-full"
      >
        {{ authStore.error }}
      </Message>
      <Button
        v-if="config.authMode === 'google'"
        @click="authStore.signInWithGoogle"
        size="large"
        class="flex items-center gap-3 px-6 py-3"
      >
        <svg
          width="20"
          height="20"
          viewBox="0 0 256 262"
          xmlns="http://www.w3.org/2000/svg"
          preserveAspectRatio="xMidYMid"
        >
          <path
            d="M255.878 133.451c0-10.734-.871-18.567-2.756-26.69H130.55v48.448h71.947c-1.45 12.04-9.283 30.172-26.69 42.356l-.244 1.622 38.755 30.023 2.685.268c24.659-22.774 38.875-56.282 38.875-96.027"
            fill="#4285F4"
          />
          <path
            d="M130.55 261.1c35.248 0 64.839-11.605 86.453-31.622l-41.196-31.913c-11.024 7.688-25.82 13.055-45.257 13.055-34.523 0-63.824-22.773-74.269-54.25l-1.531.13-40.298 31.187-.527 1.465C35.393 231.798 79.49 261.1 130.55 261.1"
            fill="#34A853"
          />
          <path
            d="M56.281 156.37c-2.756-8.123-4.351-16.827-4.351-25.82 0-8.994 1.595-17.697 4.206-25.82l-.073-1.73L15.26 71.312l-1.335.635C5.077 89.644 0 109.517 0 130.55s5.077 40.905 13.925 58.602l42.356-32.782"
            fill="#FBBC05"
          />
          <path
            d="M130.55 50.479c24.514 0 41.05 10.589 50.479 19.438l36.844-35.974C195.245 12.91 165.798 0 130.55 0 79.49 0 35.393 29.301 13.925 71.947l42.211 32.783c10.59-31.477 39.891-54.251 74.414-54.251"
            fill="#EB4335"
          />
        </svg>
        <span>Sign in with Google</span>
      </Button>
      <form
        v-if="config.authMode === 'password'"
        class="flex flex-col gap-2 w-full"
        @submit.prevent="handlePasswordLogin"
      >
        <InputText
          v-model="username"
          autocomplete="username"
          placeholder="Username"
          class="w-full"
        />
        <InputText
          v-model="password"
          type="password"
          autocomplete="current-password"
          placeholder="Password"
          class="w-full"
        />
        <Button
          type="submit"
          size="large"
          label="Sign in"
          :disabled="
            username.trim() === '' || password === '' || authStore.isLoading
          "
          :loading="authStore.isLoading"
          class="w-full"
        />
      </form>
      <Button
        v-if="!showApiKeyForm"
        type="button"
        size="large"
        severity="secondary"
        outlined
        class="flex items-center gap-3 px-6 py-3 w-full justify-center"
        @click="openApiKeyForm"
      >
        <span>Sign in with API key</span>
      </Button>
      <form
        v-else
        ref="apiKeyForm"
        class="flex flex-col gap-2 w-full"
        @submit.prevent="handleApiKeyLogin"
      >
        <InputText
          v-model="apiKey"
          type="password"
          autocomplete="current-password"
          placeholder="API key"
          class="w-full"
        />
        <Button
          type="submit"
          size="large"
          severity="secondary"
          outlined
          :disabled="apiKey.trim() === '' || authStore.isLoading"
          :loading="authStore.isLoading"
          class="flex items-center gap-3 px-6 py-3 w-full justify-center"
        >
          <span>Sign in with API key</span>
        </Button>
      </form>
      <Button
        v-if="config.allowGuest !== false"
        @click="handleGuestLogin"
        size="large"
        severity="secondary"
        outlined
        class="flex items-center gap-3 px-6 py-3 w-full justify-center"
      >
        <span>Continue as Guest</span>
      </Button>
      <a
        href="https://github.com/bebiksior/httpworkbench"
        target="_blank"
        rel="noopener noreferrer"
        draggable="false"
        aria-label="httpworkbench on GitHub"
        class="flex items-center gap-2 text-surface-400 hover:text-surface-700 dark:hover:text-surface-200 transition-colors mt-4"
      >
        <i class="pi pi-github text-xl" />
      </a>
    </div>
  </div>
</template>
