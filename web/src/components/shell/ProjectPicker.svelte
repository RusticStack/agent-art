<!--
  Project picker: the project stores on disk and "(home)". Picking one loads that project's page
  (/?project=<name>), so the lists, the graph and the live events then come from that store only and
  no other store is read. Hidden while the home has no project stores and the page is unbound.
-->
<script lang="ts">
  import { onMount } from 'svelte';
  import { api } from '@/lib/api/client';
  import { currentProject, HOME, projectPage } from '@/lib/api/project';

  const current = currentProject() ?? HOME;
  let stores = $state<string[]>([]);

  onMount(() => {
    api.projects().then((r) => { stores = r.stores ?? []; }).catch(() => { /* older server: no picker */ });
  });

  const options = $derived([HOME, ...new Set([...stores, ...(current !== HOME ? [current] : [])])].filter((v, i, a) => a.indexOf(v) === i));
  const shown = $derived(current !== HOME || stores.length > 0);

  function pick(e: Event) {
    const v = (e.currentTarget as HTMLSelectElement).value;
    if (v !== current) location.assign(projectPage(v));
  }
</script>

{#if shown}
  <select id="projectPicker" class="mono" title="Project: the store this page shows (switching loads its page)" aria-label="Project" value={current} onchange={pick}>
    {#each options as p (p)}<option value={p}>{p}</option>{/each}
  </select>
{/if}

<style>
  #projectPicker { max-width: 16em; flex: none; }
</style>
