<picture>
  <source media="(prefers-color-scheme: dark)" srcset="banner-dark.svg">
  <img src="banner.svg" width="100%" alt="">
</picture>

<h1 align="center">teasel</h1>
<p align="center">A Svelte parser. Markup, JavaScript, TypeScript and CSS are read in one go, and the scopes come with the tree.</p>

<br>

This version is not on npm yet.

## A component

`parse` answers a component's tree, and throws the first error:

```js
import { parse } from '@teasel/parser';

const root = parse(`<script>
	let count = $state(0);
</script>

<button onclick={() => count++}>{count}</button>
`);

root.instance.content;  // an ESTree Program
root.fragment.nodes[1]; // a RegularElement, 'button'
```

`read` answers the tree and all else the read found out, and does not throw:

```js
import { read } from '@teasel/parser';

const { root, error, refs, found, names } = read(source);
```

- `error`: the first thing wrong with the source, or `null`.
- `refs`: every name in the order it stands in the source, four numbers each: position, name, scope, and whether it is read, written or declared. What a node uses is what lies between its `start` and its `end`.
- `found`: for each name, the entry that declares it, or -1.
- `scopes`, `owners`, `nodes`, `givers`: the scopes and what opened them, each name's node, and where its value comes from.
- `facts`: which expressions in the markup hold an `await`, a call, a member or an assignment.

`read_script` does the same for a module such as `.svelte.js`, and `parse_css` answers a stylesheet.

## Options

- `types`: build the nodes of types. Without it types are skipped, and the tree is plain JavaScript.
- `loc`: lines and columns on the nodes of scripts. On unless `false`.
- `recover`: answer a tree whatever the source holds, for editors. Code that is half typed costs what is broken and not the rest.
- `warn`: called with each warning.

## Working on it

```bash
npm install
npm test
npm run types
```

The tests compare trees, errors and scopes with what Svelte's own compiler makes of the same source. Most take directories, and then read every component in them: `node test/judge.js ../my-app/src`.

## License

MIT
