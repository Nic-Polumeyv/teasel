<script>
	import C from './C.svelte';
	let x = 1;
</script>
<C title={x} let:x {x}>
	{x}
	{#if x}{x}{/if}
	<p slot="a">{x}</p>
	<svelte:fragment slot="b">{x}</svelte:fragment>
	<p slot="c" let:x title={x}>{x}</p>
	<p slot={x}>{x}</p>
	<C slot="d" title={x} let:x={y}>{x}{y}<p slot="a">{x}{y}</p></C>
</C>
<svelte:component this={x} {x} let:x>{x}<p slot="a">{x}</p></svelte:component>
<C><svelte:component this={x} slot="a" let:x {x}>{x}</svelte:component></C>
<C><svelte:element this={x} slot="a" let:x>{x}</svelte:element></C>
<div let:x title={x}>{x}</div>
