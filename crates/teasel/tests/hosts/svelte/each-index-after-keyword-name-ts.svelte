<script lang="ts">
	let x: any = {};
	type T = number;
</script>

{#each x<T>, i}{i}{/each}
{#each x.foo<T>, i}{i}{/each}
{#each x.default<T>, i}{i}{/each}
{#each x.default as T, i}{i}{/each}
{#each x.default satisfies T, i}{i}{/each}
{#each x.default as T[] as y, i}{y}{i}{/each}
{#each x.default satisfies T[] as y, i}{y}{i}{/each}
