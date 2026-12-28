import { createApiClient } from '@solidtime/api'
import { computed, ref } from 'vue'

/*
 * Remote Working Desktop runs the API itself. The main process listens on a
 * free port on 127.0.0.1 (src/main/localApi) and hands the base URL to every
 * window as a command line argument, which the preload script puts on this
 * object - so the client points at the right port before the first request.
 *
 * Nothing leaves the machine and there is nothing to authenticate against: the
 * store behind that URL holds exactly one user, created on first start.
 */
const localApiEndpoint = ref(window.electronAPI.localApiEndpoint)

/* Only reached if a window was built before the API came up. Ask the main
   process once and repoint the client when the answer arrives. */
if (localApiEndpoint.value === null) {
    void window.electronAPI.getLocalApiEndpoint().then((endpoint) => {
        localApiEndpoint.value = endpoint
    })
}

export const apiClient = computed(() =>
    createApiClient(localApiEndpoint.value ?? 'http://127.0.0.1/api', {
        /* The local API is this app's own code, and its replies are built from the
           shapes the client expects - validating both ends buys nothing. */
        validate: 'none',
    })
)
