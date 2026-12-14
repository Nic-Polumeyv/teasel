<picture>
  <source media="(prefers-color-scheme: dark)" srcset="banner-dark.svg">
  <img src="banner.svg" width="100%" alt="">
</picture>

<h1 align="center">teasel</h1>
<p align="center">A Svelte parser in Rust. A component's JavaScript and TypeScript come back as ESTree, in the same tree.</p>

<br>

```bash
npm install @teasel/parser
```

## A component

`parse` reads a Svelte component and returns its `Root`:

```js
import { parse } from '@teasel/parser';

const source = `<script>
	let count = $state(0);
</script>

<button onclick={() => count++}>{count}</button>
`;

const { node } = parse(source);
```

```text
Root 0..93
├─ instance: Script 0..42  context 'default'
│  └─ content: Program 8..33               ESTree from here down
├─ fragment: Fragment
│  ├─ Text 42..44  '\n\n'
│  └─ RegularElement 44..92  name 'button'
│     ├─ attributes: [Attribute 52..75  name 'onclick'
│     │               value: ExpressionTag 60..75 → ArrowFunctionExpression]
│     └─ fragment: Fragment
│        └─ ExpressionTag 76..83 → Identifier 'count'
├─ css: null     (the top-level <style>, its sheet read, when there is one)
├─ js: []  options: null  comments: [the script's comments]
```

The markup's nodes are Svelte's: elements (`RegularElement`, `Component`, `SvelteHead` and the other `svelte:` tags), `Text` and `Comment`, attributes and directives (`Attribute`, `SpreadAttribute`, `BindDirective`, `OnDirective`, …), blocks (`IfBlock`, `EachBlock`, `AwaitBlock`, `KeyBlock`, `SnippetBlock`) and tags (`ExpressionTag`, `HtmlTag`, `ConstTag`, `RenderTag`, …). Every JavaScript expression, pattern and script inside them is ESTree. The package's TypeScript types name every node and field: `AST.Root`, `AST.EachBlock` and so on, exported as the namespace `AST`.

A component is TypeScript when a script tag says `lang="ts"`, and is then read in the TS-ESTree shape. Its scripts are read as modules.

## JavaScript and CSS

`parseModule` reads JavaScript as a module, and `parseCss` reads a stylesheet:

```js
import { parseModule, parseCss } from '@teasel/parser';

parseModule('let x = 1').node;     // an ESTree Program
parseCss('a { color: red }').node; // a StyleSheet
```

`children` is exported too: for every node type a parse answers with, the fields that hold a node or a list of nodes, which is what a walk over the tree follows. `extras` lists the fields TypeScript may add to a node of any type.

## The answer

Each of the three returns an object, the answer. Its `node` is the tree, or `null` when the text cannot be read: see Errors. Beside the tree, a component's answer and a module's have:

- `comments`: every comment in source order. The same objects go in `leadingComments`, `trailingComments` and `innerComments` on the nodes.
- `scopes`, `bindings` and `references`, and for a component `roots`. See Scopes.

An expression the markup holds that is written in parentheses has `parenthesized: true`; nothing inside it has, and nothing in a script.

A stylesheet's answer has its `node` alone.

`parse` takes two options, `parseModule` and `parseCss` none:

- `erase` hands back JavaScript for a component in TypeScript: the types are removed in the same pass, and the answer adds `typescript`, the list of what could not be removed because it does something at runtime: enums, namespaces with values, parameter properties, `export =`, `import =`, decorators and accessor fields. A component in JavaScript is read as it is.
- `errorRecovery`: a tree where a parse would fail. See Errors.

An unknown option, or a value that is not `true` or `false`, throws a `TypeError`.

## Positions

`start` and `end` are UTF-16 offsets into the text you passed, the way JavaScript strings count. Nodes have no `loc`; `answer.locate(offset)` gives the line, from 1, and the column, in UTF-16 units from 0:

```js
const answer = parse(source);
answer.locate(76); // { line: 5, column: 32 }
```

A line ends at `\n`, `\r\n`, a lone `\r`, U+2028 or U+2029. Calls in source order cost least.

## Scopes

An identifier can tell you what it refers to. The tree stays plain: the facts are reached through three functions.

```js
import { parse, referenceOf, scopeOf, bindingOf, parentOf } from '@teasel/parser';

const answer = parse(source);
const [, button] = answer.node.fragment.nodes;
const tag = button.fragment.nodes[0];

referenceOf(tag.expression).binding; // { name: 'count', kind: 'let', scope, node, declaration, … }
scopeOf(answer.node.fragment).kind;  // 'fragment'
bindingOf(answer, scopeOf(answer.node.fragment), 'count'); // the same binding, by its name
parentOf(tag);                       // the Fragment that lists it
```

- `referenceOf(identifier)`: the reference it makes, with the `binding` it resolves to, `null` for a global; for the identifier that declares a name, the binding itself. A reference says whether it `read`s, `write`s or `mutate`s, and `writeExpr` is what a write assigns. A binding says whether any reference left it `reassigned` or `mutated`.
- `scopeOf(node)`: the scope the node opens, when it opens one. A component's `Root` opens the module scope, each script its own, and every fragment a scope of its own, so a block's body sees what the block declares.
- `bindingOf(answer, scope, name)`: the binding a name resolves to from a scope, `null` for a global: for a name no identifier of the source spells, an identifier having `referenceOf`.
- `parentOf(node)`: the node it hangs from.

What the markup declares, an `{#each}` context or a snippet's parameters, is a binding of kind `pattern`. The answer's `roots` lists each piece of JavaScript in the component, the scripts and every expression of the markup, with the scopes, bindings and references made inside it. The facts sit on the nodes under symbol keys: a spread copies them, `structuredClone` and JSON drop them, and they belong to the answer they came with.

## Errors

A parse that cannot answer returns its error where the node would be: a `code` to branch on, `args` naming what it is about, and `pos` and `end` saying where.

```js
const answer = parse('<div>{#if a}</div>');
answer.node;       // null
answer.error.code; // 'element_invalid_closing_tag'
answer.error.args; // ['div']
answer.error.pos;  // 12
answer.locate(12); // { line: 1, column: 12 }
```

An error has the code Svelte's compiler gives it, `args` in the order that error's message takes them, and `pos` and `end` as Svelte reports them, so Svelte raises it in one line:

```js
if (answer.node === null) e[answer.error.code]({ start: answer.error.pos, end: answer.error.end }, ...answer.error.args);
```

Every error in JavaScript or TypeScript is `js_parse_error`, its one argument the sentence that says what is wrong, and `end` is `pos`. Every code is in the type `Code`.

With `errorRecovery` the parse reads on past an error: the tree holds what could be read, and nothing lists what was passed over. Something missing is an `Identifier` named `''` of no width where it was expected, so every node keeps the fields of its type.

## Rust and the command line

The crate has no dependencies.

```rust
use teasel::Options;

let (ast, parsed) = teasel::parse(source, Options(Options::SVELTE), None);
let json = teasel::estree::parse(source, Options(Options::SVELTE));
```

```
teasel --svelte App.svelte
teasel --typescript file.ts
teasel --stylesheet style.css
```

The binary prints the answer as JSON. `teasel --batch` reads jobs from stdin, each a header line `FLAGS LENGTH` followed by the source: the flags are the options as one number, 256 for a stylesheet and 512 for a component.

## Build and test

```
cargo build --release
cargo test --release
cd npm
npm ci                 # the pinned TypeScript
npm run build          # the Node addon, and the JavaScript and declarations from the TypeScript
npm run build:wasm     # the WebAssembly module; wasm-opt (binaryen) on the PATH; everything lands in dist/
npm test
```

Node, and a bundle built for Node, resolve `@teasel/parser` to the addon, and everything else to the WebAssembly module, with the same API. Where the addon does not load, Node takes the WebAssembly module too.

The Rust tests pin an answer beside every component under `crates/teasel/tests/hosts/svelte`, and a hash of the answers to Svelte's own test components in `crates/teasel/tests/svelte.hashes` when Svelte is cloned into `crates/teasel/tests/svelte` as CI does it. `UPDATE=1` rewrites the pins once a change is meant.

<br>

<p align="center"><sub>Named after the plant whose dried heads were used to tease apart wool fibres and raise the nap on cloth.</sub></p>
