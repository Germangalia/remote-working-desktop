<script setup lang="ts">
import { onMounted } from 'vue'
import MiniControls from './components/MiniControls.vue'
import { useTheme } from './utils/theme.ts'

onMounted(() => {
    useTheme()
})
</script>

<template>
    <MiniControls></MiniControls>
</template>

<style scoped></style>
