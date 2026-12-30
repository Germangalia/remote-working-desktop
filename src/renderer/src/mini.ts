import { createApp } from 'vue'
import Mini from './Mini.vue'
import './style.css'
import { QueryClient, VueQueryPlugin } from '@tanstack/vue-query'
import { setupQuerySync } from './utils/querySync'
import { SolidtimeComposables } from '@solidtime/composables'
import { apiClient } from './utils/api'
import {
    currentMembershipId,
    currentOrganizationId,
    selectOrganization,
} from './utils/myMemberships'
const app = createApp(Mini)

const queryClient = new QueryClient()
setupQuerySync(queryClient)

app.use(VueQueryPlugin, { queryClient })
app.use(SolidtimeComposables, {
    apiClient: () => apiClient.value,
    currentOrganizationId,
    currentMembershipId,
    selectOrganization,
})
app.mount('#app')
