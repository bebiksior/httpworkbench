<script setup lang="ts">
import Button from "primevue/button";
import Message from "primevue/message";

defineProps<{ message: string }>();
const emit = defineEmits<{ retry: [] }>();
</script>

<template>
  <Message
    severity="error"
    :closable="false"
    class="flex items-center justify-between gap-4"
  >
    <span class="flex-1">{{ message }}</span>
    <Button
      label="Retry"
      size="small"
      text
      severity="contrast"
      @click="emit('retry')"
    />
  </Message>
</template>
