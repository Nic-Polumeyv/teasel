# @teasel/parser

## 0.1.1

### Patch Changes

- [#324](https://github.com/Nic-Polumeyv/teasel/pull/324) [`07861ce`](https://github.com/Nic-Polumeyv/teasel/commit/07861ce1f91f86b580540f7c1bbe49a038c78080) Thanks [@Nic-Polumeyv](https://github.com/Nic-Polumeyv)! - A `class:` or `style:` without a value whose name is not a variable's, `<div class:a-b>`, is `directive_invalid_shorthand`, as to Svelte

- [#324](https://github.com/Nic-Polumeyv/teasel/pull/324) [`07861ce`](https://github.com/Nic-Polumeyv/teasel/commit/07861ce1f91f86b580540f7c1bbe49a038c78080) Thanks [@Nic-Polumeyv](https://github.com/Nic-Polumeyv)! - Elements and blocks nested more than 64 deep are `template_too_deep`, as to Svelte, under `errorRecovery` too

- [#324](https://github.com/Nic-Polumeyv/teasel/pull/324) [`07861ce`](https://github.com/Nic-Polumeyv/teasel/commit/07861ce1f91f86b580540f7c1bbe49a038c78080) Thanks [@Nic-Polumeyv](https://github.com/Nic-Polumeyv)! - A comment after an expression in the markup trails it past any whitespace, as to Svelte

## 0.1.0

### Minor Changes

- [#287](https://github.com/Nic-Polumeyv/teasel/pull/287) [`f8b0841`](https://github.com/Nic-Polumeyv/teasel/commit/f8b084124e29ddc52d048c107d06b56c90aa0989) Thanks [@Nic-Polumeyv](https://github.com/Nic-Polumeyv)! - `parse` reads a Svelte component, `parseModule` a module and `parseCss` a stylesheet, each taking only the options it uses: the language argument, `parseAt` with its pieces and `until`, `@teasel/parser/grammar` and the options `sourceType` and `allow…` are removed, an answer has no `end`, and the type `Root` of an answer's `roots` is now `JsRoot`

### Patch Changes

- [#307](https://github.com/Nic-Polumeyv/teasel/pull/307) [`1c79f80`](https://github.com/Nic-Polumeyv/teasel/commit/1c79f8001c547b093a65c5dad28cede57f6b5ed6) Thanks [@Nic-Polumeyv](https://github.com/Nic-Polumeyv)! - A component's answer and a module's always list `comments`, `scopes`, `bindings` and `references`: the `comments` and `scopes` options are gone

- [#293](https://github.com/Nic-Polumeyv/teasel/pull/293) [`8398dc9`](https://github.com/Nic-Polumeyv/teasel/commit/8398dc911b11229c4091d7fa79efccdd9a1e84b1) Thanks [@Nic-Polumeyv](https://github.com/Nic-Polumeyv)! - `{:then }` and `{:catch }` with a space and no pattern are errors, as they are to Svelte

- [#311](https://github.com/Nic-Polumeyv/teasel/pull/311) [`6e4e48c`](https://github.com/Nic-Polumeyv/teasel/commit/6e4e48c730babb1790ac658e75fb042b5d8ad225) Thanks [@Nic-Polumeyv](https://github.com/Nic-Polumeyv)! - `children` and `extras` are exports of their own: they were on `js`, which is gone

- [#262](https://github.com/Nic-Polumeyv/teasel/pull/262) [`513b766`](https://github.com/Nic-Polumeyv/teasel/commit/513b766aca2a963a774d51fa0700f79a65c89f72) Thanks [@Nic-Polumeyv](https://github.com/Nic-Polumeyv)! - The first parse in a process is faster

- [#320](https://github.com/Nic-Polumeyv/teasel/pull/320) [`245ff7b`](https://github.com/Nic-Polumeyv/teasel/commit/245ff7b225754930d2133c54ea11c69ef77c4c22) Thanks [@Nic-Polumeyv](https://github.com/Nic-Polumeyv)! - `let:` names reach what they do in Svelte: a component's own attributes and a child with a `slot` resolve outside them, and `this` inside them where the element is in a slot itself or is a `svelte:element`

- [#312](https://github.com/Nic-Polumeyv/teasel/pull/312) [`811110e`](https://github.com/Nic-Polumeyv/teasel/commit/811110e8343cada3c66b92dcec1397508b67feca) Thanks [@Nic-Polumeyv](https://github.com/Nic-Polumeyv)! - A tag whose name starts with a capital letter, `<É />` too, is a component, and `<Ⓐ />` is `tag_invalid_name`, as to Svelte.

- [#312](https://github.com/Nic-Polumeyv/teasel/pull/312) [`811110e`](https://github.com/Nic-Polumeyv/teasel/commit/811110e8343cada3c66b92dcec1397508b67feca) Thanks [@Nic-Polumeyv](https://github.com/Nic-Polumeyv)! - A `{@const}`'s declarator ends where its value does, and a comment after the value trails the value

- [#312](https://github.com/Nic-Polumeyv/teasel/pull/312) [`811110e`](https://github.com/Nic-Polumeyv/teasel/commit/811110e8343cada3c66b92dcec1397508b67feca) Thanks [@Nic-Polumeyv](https://github.com/Nic-Polumeyv)! - `:nth-child()` takes `-1`, `2N` and `-n`, as Svelte reads them.

- [#312](https://github.com/Nic-Polumeyv/teasel/pull/312) [`811110e`](https://github.com/Nic-Polumeyv/teasel/commit/811110e8343cada3c66b92dcec1397508b67feca) Thanks [@Nic-Polumeyv](https://github.com/Nic-Polumeyv)! - In a style sheet `<!--` and `-->` are skipped at its top only, and no longer hide the rules after them.

- [#312](https://github.com/Nic-Polumeyv/teasel/pull/312) [`811110e`](https://github.com/Nic-Polumeyv/teasel/commit/811110e8343cada3c66b92dcec1397508b67feca) Thanks [@Nic-Polumeyv](https://github.com/Nic-Polumeyv)! - `URL(` in any case is a function in a style sheet.

- [#293](https://github.com/Nic-Polumeyv/teasel/pull/293) [`8398dc9`](https://github.com/Nic-Polumeyv/teasel/commit/8398dc911b11229c4091d7fa79efccdd9a1e84b1) Thanks [@Nic-Polumeyv](https://github.com/Nic-Polumeyv)! - `{@debug (a)}` and `{@debug(a)}` parse, a parenthesized name being a name to Svelte

- [#313](https://github.com/Nic-Polumeyv/teasel/pull/313) [`04d5105`](https://github.com/Nic-Polumeyv/teasel/commit/04d510503bfa43fefe9ed15d597b449c05879045) Thanks [@Nic-Polumeyv](https://github.com/Nic-Polumeyv)! - `{#each x.default, i}` and `{#each x<T>, i}` keep their index: a keyword read as a member name, a template, or type arguments end the expression as any name does

- [#265](https://github.com/Nic-Polumeyv/teasel/pull/265) [`441dc87`](https://github.com/Nic-Polumeyv/teasel/commit/441dc87f07dc88303bc80e7e72cd263d1de3bfcb) Thanks [@Nic-Polumeyv](https://github.com/Nic-Polumeyv)! - A document with many elements parses faster

- [#312](https://github.com/Nic-Polumeyv/teasel/pull/312) [`811110e`](https://github.com/Nic-Polumeyv/teasel/commit/811110e8343cada3c66b92dcec1397508b67feca) Thanks [@Nic-Polumeyv](https://github.com/Nic-Polumeyv)! - The `raw` of the `Literal` a `svelte:element`'s text `this` becomes is its value as a single-quoted JavaScript string.

- [#292](https://github.com/Nic-Polumeyv/teasel/pull/292) [`76a7728`](https://github.com/Nic-Polumeyv/teasel/commit/76a7728c8de8079baf8e088c42cba5f2b95b5d06) Thanks [@Nic-Polumeyv](https://github.com/Nic-Polumeyv)! - `<svelte:element this="h{n}">` parses, its tag read from the first part of the value as Svelte reads it

- [#312](https://github.com/Nic-Polumeyv/teasel/pull/312) [`811110e`](https://github.com/Nic-Polumeyv/teasel/commit/811110e8343cada3c66b92dcec1397508b67feca) Thanks [@Nic-Polumeyv](https://github.com/Nic-Polumeyv)! - The Node engine loaded twice in one process, as by a test runner, answers in each.

- [#312](https://github.com/Nic-Polumeyv/teasel/pull/312) [`811110e`](https://github.com/Nic-Polumeyv/teasel/commit/811110e8343cada3c66b92dcec1397508b67feca) Thanks [@Nic-Polumeyv](https://github.com/Nic-Polumeyv)! - Erasing keeps a `declare` or `abstract` field a decorator runs on, so that the decorator is listed in `typescript`

- [#307](https://github.com/Nic-Polumeyv/teasel/pull/307) [`1c79f80`](https://github.com/Nic-Polumeyv/teasel/commit/1c79f8001c547b093a65c5dad28cede57f6b5ed6) Thanks [@Nic-Polumeyv](https://github.com/Nic-Polumeyv)! - `parse` takes `erase: true` where it took `typescript: 'erase'`, and a component in JavaScript is read as it is: the `typescript` option is gone

- [#293](https://github.com/Nic-Polumeyv/teasel/pull/293) [`8398dc9`](https://github.com/Nic-Polumeyv/teasel/commit/8398dc911b11229c4091d7fa79efccdd9a1e84b1) Thanks [@Nic-Polumeyv](https://github.com/Nic-Polumeyv)! - An error no longer has `line` and `column`: `pos` and `end` say where it is

- [#312](https://github.com/Nic-Polumeyv/teasel/pull/312) [`811110e`](https://github.com/Nic-Polumeyv/teasel/commit/811110e8343cada3c66b92dcec1397508b67feca) Thanks [@Nic-Polumeyv](https://github.com/Nic-Polumeyv)! - `-a ** b` in the markup fails at `**`, as JavaScript's error.

- [#312](https://github.com/Nic-Polumeyv/teasel/pull/312) [`811110e`](https://github.com/Nic-Polumeyv/teasel/commit/811110e8343cada3c66b92dcec1397508b67feca) Thanks [@Nic-Polumeyv](https://github.com/Nic-Polumeyv)! - TypeScript in a component without `lang="ts"` gets Svelte's "did you forget to add `lang="ts"`?" error.

- [#312](https://github.com/Nic-Polumeyv/teasel/pull/312) [`811110e`](https://github.com/Nic-Polumeyv/teasel/commit/811110e8343cada3c66b92dcec1397508b67feca) Thanks [@Nic-Polumeyv](https://github.com/Nic-Polumeyv)! - Under `errorRecovery`, a half-typed attribute such as `<div class=` keeps its element.

- [#293](https://github.com/Nic-Polumeyv/teasel/pull/293) [`8398dc9`](https://github.com/Nic-Polumeyv/teasel/commit/8398dc911b11229c4091d7fa79efccdd9a1e84b1) Thanks [@Nic-Polumeyv](https://github.com/Nic-Polumeyv)! - An error in JavaScript or TypeScript is `js_parse_error`, as it is to Svelte, with one argument: the sentence that says what is wrong

- [#293](https://github.com/Nic-Polumeyv/teasel/pull/293) [`8398dc9`](https://github.com/Nic-Polumeyv/teasel/commit/8398dc911b11229c4091d7fa79efccdd9a1e84b1) Thanks [@Nic-Polumeyv](https://github.com/Nic-Polumeyv)! - JavaScript and TypeScript in a component parse faster

- [#275](https://github.com/Nic-Polumeyv/teasel/pull/275) [`4dbfc00`](https://github.com/Nic-Polumeyv/teasel/commit/4dbfc00a9b19e7db8ea66f19f62444810310b2d0) Thanks [@Nic-Polumeyv](https://github.com/Nic-Polumeyv)! - Parsing is up to 2% faster

- [#290](https://github.com/Nic-Polumeyv/teasel/pull/290) [`1c350f6`](https://github.com/Nic-Polumeyv/teasel/commit/1c350f6835aa828602daa11aba300f0bed09904e) Thanks [@Nic-Polumeyv](https://github.com/Nic-Polumeyv)! - A component parses about 10% faster

- [#293](https://github.com/Nic-Polumeyv/teasel/pull/293) [`8398dc9`](https://github.com/Nic-Polumeyv/teasel/commit/8398dc911b11229c4091d7fa79efccdd9a1e84b1) Thanks [@Nic-Polumeyv](https://github.com/Nic-Polumeyv)! - The native build is smaller, and a process's first parse under WebAssembly is faster

- [#289](https://github.com/Nic-Polumeyv/teasel/pull/289) [`eb35eae`](https://github.com/Nic-Polumeyv/teasel/commit/eb35eaeaf467d7d4d0f15e1bf61b7f2a2219817e) Thanks [@Nic-Polumeyv](https://github.com/Nic-Polumeyv)! - Scripts parse 1 to 3% faster in WebAssembly

- [#250](https://github.com/Nic-Polumeyv/teasel/pull/250) [`41d5914`](https://github.com/Nic-Polumeyv/teasel/commit/41d5914195d871492c819bf8707c2e10c657ccd2) Thanks [@Nic-Polumeyv](https://github.com/Nic-Polumeyv)! - Nodes no longer carry `loc`, and the `locations` option is gone: `answer.locate(offset)` gives an offset's line and column

- [#312](https://github.com/Nic-Polumeyv/teasel/pull/312) [`811110e`](https://github.com/Nic-Polumeyv/teasel/commit/811110e8343cada3c66b92dcec1397508b67feca) Thanks [@Nic-Polumeyv](https://github.com/Nic-Polumeyv)! - With `errorRecovery`, `{#each a. as item}` and `{#await a. then value}` read the pattern after the word, an empty identifier standing for the expression

- [#312](https://github.com/Nic-Polumeyv/teasel/pull/312) [`811110e`](https://github.com/Nic-Polumeyv/teasel/commit/811110e8343cada3c66b92dcec1397508b67feca) Thanks [@Nic-Polumeyv](https://github.com/Nic-Polumeyv)! - A name declared twice in the markup, by two `{@const}` tags or an each block's context and index, no longer fails the parse: the second declaration refers to the first binding, and Svelte's analysis refuses it

- [#312](https://github.com/Nic-Polumeyv/teasel/pull/312) [`811110e`](https://github.com/Nic-Polumeyv/teasel/commit/811110e8343cada3c66b92dcec1397508b67feca) Thanks [@Nic-Polumeyv](https://github.com/Nic-Polumeyv)! - JavaScript in the markup that runs into the end of the input is `unexpected_eof`.

- [#312](https://github.com/Nic-Polumeyv/teasel/pull/312) [`811110e`](https://github.com/Nic-Polumeyv/teasel/commit/811110e8343cada3c66b92dcec1397508b67feca) Thanks [@Nic-Polumeyv](https://github.com/Nic-Polumeyv)! - A pattern in the markup fails where and as Svelte's does: `{#each x as [a.b]}`, which parsed, is `Unexpected token`, and `[x?]` in TypeScript is `A binding element cannot be optional`.

- [#307](https://github.com/Nic-Polumeyv/teasel/pull/307) [`1c79f80`](https://github.com/Nic-Polumeyv/teasel/commit/1c79f8001c547b093a65c5dad28cede57f6b5ed6) Thanks [@Nic-Polumeyv](https://github.com/Nic-Polumeyv)! - `parseModule` reads JavaScript alone, and `parseModule` and `parseCss` take no options

- [#293](https://github.com/Nic-Polumeyv/teasel/pull/293) [`8398dc9`](https://github.com/Nic-Polumeyv/teasel/commit/8398dc911b11229c4091d7fa79efccdd9a1e84b1) Thanks [@Nic-Polumeyv](https://github.com/Nic-Polumeyv)! - An element name with one character after its colon, `<a:b>`, is an error, as it is to Svelte

- [#293](https://github.com/Nic-Polumeyv/teasel/pull/293) [`8398dc9`](https://github.com/Nic-Polumeyv/teasel/commit/8398dc911b11229c4091d7fa79efccdd9a1e84b1) Thanks [@Nic-Polumeyv](https://github.com/Nic-Polumeyv)! - An input nested too deep fails with 'Maximum nesting depth exceeded' instead of ending the process

- [#307](https://github.com/Nic-Polumeyv/teasel/pull/307) [`1c79f80`](https://github.com/Nic-Polumeyv/teasel/commit/1c79f8001c547b093a65c5dad28cede57f6b5ed6) Thanks [@Nic-Polumeyv](https://github.com/Nic-Polumeyv)! - A scope's `kind` is never `'with'`: a module has no `with` statement

- [#312](https://github.com/Nic-Polumeyv/teasel/pull/312) [`811110e`](https://github.com/Nic-Polumeyv/teasel/commit/811110e8343cada3c66b92dcec1397508b67feca) Thanks [@Nic-Polumeyv](https://github.com/Nic-Polumeyv)! - A numeric character reference decodes as Svelte decodes it: NUL, a surrogate and what is past U+10FFFF are U+FFFD, and U+10FFFF is itself

- [#293](https://github.com/Nic-Polumeyv/teasel/pull/293) [`8398dc9`](https://github.com/Nic-Polumeyv/teasel/commit/8398dc911b11229c4091d7fa79efccdd9a1e84b1) Thanks [@Nic-Polumeyv](https://github.com/Nic-Polumeyv)! - `a ?? b && c`, an escaped `new` and `async.x(a) => b` are errors; `a < b >= c` in TypeScript, `@a<T>()` and `catch (e) { for (var e of x); }` parse

- [#316](https://github.com/Nic-Polumeyv/teasel/pull/316) [`ca5a536`](https://github.com/Nic-Polumeyv/teasel/commit/ca5a53617fa05b8b09c661222f735479b3f7a0cb) Thanks [@Nic-Polumeyv](https://github.com/Nic-Polumeyv)! - The engine reads a component in fewer instructions: 3.7% fewer with a plain script, 0.6% fewer with a TypeScript one

- [#307](https://github.com/Nic-Polumeyv/teasel/pull/307) [`1c79f80`](https://github.com/Nic-Polumeyv/teasel/commit/1c79f8001c547b093a65c5dad28cede57f6b5ed6) Thanks [@Nic-Polumeyv](https://github.com/Nic-Polumeyv)! - The expression of a tag, a block, an attribute or a directive has `parenthesized: true` when it is written in parentheses, and no other node does: the `parenthesized` option is gone

- [#293](https://github.com/Nic-Polumeyv/teasel/pull/293) [`8398dc9`](https://github.com/Nic-Polumeyv/teasel/commit/8398dc911b11229c4091d7fa79efccdd9a1e84b1) Thanks [@Nic-Polumeyv](https://github.com/Nic-Polumeyv)! - Scripts with many whole numbers parse up to 0.9% faster

- [#293](https://github.com/Nic-Polumeyv/teasel/pull/293) [`8398dc9`](https://github.com/Nic-Polumeyv/teasel/commit/8398dc911b11229c4091d7fa79efccdd9a1e84b1) Thanks [@Nic-Polumeyv](https://github.com/Nic-Polumeyv)! - A hex, octal or binary number above 2^53 has the value JavaScript gives it: it was rounded at every digit

- [#293](https://github.com/Nic-Polumeyv/teasel/pull/293) [`8398dc9`](https://github.com/Nic-Polumeyv/teasel/commit/8398dc911b11229c4091d7fa79efccdd9a1e84b1) Thanks [@Nic-Polumeyv](https://github.com/Nic-Polumeyv)! - With `errorRecovery` an answer no longer has `errors`: the tree is all a recovering parse gives

- [#274](https://github.com/Nic-Polumeyv/teasel/pull/274) [`6449075`](https://github.com/Nic-Polumeyv/teasel/commit/6449075fce627cbc2f744c4462d061b5af8c3911) Thanks [@Nic-Polumeyv](https://github.com/Nic-Polumeyv)! - A regular expression error points at what is wrong in the pattern or flags, `\k` in a class beside a named group is an error, and groups nest to any depth

- [#293](https://github.com/Nic-Polumeyv/teasel/pull/293) [`8398dc9`](https://github.com/Nic-Polumeyv/teasel/commit/8398dc911b11229c4091d7fa79efccdd9a1e84b1) Thanks [@Nic-Polumeyv](https://github.com/Nic-Polumeyv)! - `{@render x}` with anything but a call is an error, as it is to Svelte

- [#293](https://github.com/Nic-Polumeyv/teasel/pull/293) [`8398dc9`](https://github.com/Nic-Polumeyv/teasel/commit/8398dc911b11229c4091d7fa79efccdd9a1e84b1) Thanks [@Nic-Polumeyv](https://github.com/Nic-Polumeyv)! - `eval` and `arguments` cannot name what a component declares or reads by shorthand, as they cannot to Svelte

- [#317](https://github.com/Nic-Polumeyv/teasel/pull/317) [`ff8eb11`](https://github.com/Nic-Polumeyv/teasel/commit/ff8eb11a1db557cfb8f58c1f3c9c6169c0ecb2ea) Thanks [@Nic-Polumeyv](https://github.com/Nic-Polumeyv)! - A module parses in 0.8% fewer instructions and a component in 0.3% to 0.4% fewer

- [#277](https://github.com/Nic-Polumeyv/teasel/pull/277) [`e8fdda5`](https://github.com/Nic-Polumeyv/teasel/commit/e8fdda54ef765e1b8955bd12464b520bfe2ee22a) Thanks [@Nic-Polumeyv](https://github.com/Nic-Polumeyv)! - A stack overflow inside the WebAssembly engine can no longer leave the broken engine in place

- [#293](https://github.com/Nic-Polumeyv/teasel/pull/293) [`8398dc9`](https://github.com/Nic-Polumeyv/teasel/commit/8398dc911b11229c4091d7fa79efccdd9a1e84b1) Thanks [@Nic-Polumeyv](https://github.com/Nic-Polumeyv)! - A parse that cannot answer returns `{ node: null, error: { code, values, pos, end } }` instead of throwing a `SyntaxError`, `values` holding what `args` did by the names Svelte's message gives them, and `answer.locate(error.pos)` gives its line and column

- [#312](https://github.com/Nic-Polumeyv/teasel/pull/312) [`811110e`](https://github.com/Nic-Polumeyv/teasel/commit/811110e8343cada3c66b92dcec1397508b67feca) Thanks [@Nic-Polumeyv](https://github.com/Nic-Polumeyv)! - A root `<script>` ends only at `</script>` in lowercase, whitespace allowed before the `>`.

- [#271](https://github.com/Nic-Polumeyv/teasel/pull/271) [`00b1e41`](https://github.com/Nic-Polumeyv/teasel/commit/00b1e419281b7671d156239f4e8e600bbfa42daa) Thanks [@Nic-Polumeyv](https://github.com/Nic-Polumeyv)! - A document with a script parses faster

- [#293](https://github.com/Nic-Polumeyv/teasel/pull/293) [`8398dc9`](https://github.com/Nic-Polumeyv/teasel/commit/8398dc911b11229c4091d7fa79efccdd9a1e84b1) Thanks [@Nic-Polumeyv](https://github.com/Nic-Polumeyv)! - `<script server>` and the other attributes Svelte reserves on a script are errors, as they are to Svelte

- [#306](https://github.com/Nic-Polumeyv/teasel/pull/306) [`c4770ae`](https://github.com/Nic-Polumeyv/teasel/commit/c4770aed908507eecdb775e85fa9807f422f7820) Thanks [@Nic-Polumeyv](https://github.com/Nic-Polumeyv)! - A setter whose rest parameter follows a `this` parameter is an error, as one without `this` already was

- [#312](https://github.com/Nic-Polumeyv/teasel/pull/312) [`811110e`](https://github.com/Nic-Polumeyv/teasel/commit/811110e8343cada3c66b92dcec1397508b67feca) Thanks [@Nic-Polumeyv](https://github.com/Nic-Polumeyv)! - `{#snippet name<T>()}` without `lang="ts"` is `expected_token` `(`.

- [#312](https://github.com/Nic-Polumeyv/teasel/pull/312) [`811110e`](https://github.com/Nic-Polumeyv/teasel/commit/811110e8343cada3c66b92dcec1397508b67feca) Thanks [@Nic-Polumeyv](https://github.com/Nic-Polumeyv)! - A snippet's parameters that do not read fail with the JavaScript error where they fail.

- [#293](https://github.com/Nic-Polumeyv/teasel/pull/293) [`8398dc9`](https://github.com/Nic-Polumeyv/teasel/commit/8398dc911b11229c4091d7fa79efccdd9a1e84b1) Thanks [@Nic-Polumeyv](https://github.com/Nic-Polumeyv)! - `{#each x as[a]}` and `{#await x then{a}}` are errors, as they are to Svelte: whitespace follows the word

- [#312](https://github.com/Nic-Polumeyv/teasel/pull/312) [`811110e`](https://github.com/Nic-Polumeyv/teasel/commit/811110e8343cada3c66b92dcec1397508b67feca) Thanks [@Nic-Polumeyv](https://github.com/Nic-Polumeyv)! - `{#each as}`, `{#each as as x}` and `{#await then}` parse, the word read as the block's expression as Svelte reads it

- [#312](https://github.com/Nic-Polumeyv/teasel/pull/312) [`811110e`](https://github.com/Nic-Polumeyv/teasel/commit/811110e8343cada3c66b92dcec1397508b67feca) Thanks [@Nic-Polumeyv](https://github.com/Nic-Polumeyv)! - A root `<style>` ends only at `</style>` in lowercase, whitespace allowed before the `>`, as Svelte means it to: `</STYLE>`, `</style x>` and `</styles>` are errors

- [#293](https://github.com/Nic-Polumeyv/teasel/pull/293) [`8398dc9`](https://github.com/Nic-Polumeyv/teasel/commit/8398dc911b11229c4091d7fa79efccdd9a1e84b1) Thanks [@Nic-Polumeyv](https://github.com/Nic-Polumeyv)! - An error in a component's markup or styles has the code, the arguments and the position Svelte's compiler gives it

- [#312](https://github.com/Nic-Polumeyv/teasel/pull/312) [`811110e`](https://github.com/Nic-Polumeyv/teasel/commit/811110e8343cada3c66b92dcec1397508b67feca) Thanks [@Nic-Polumeyv](https://github.com/Nic-Polumeyv)! - Every `<` in the markup opens a tag, as it does to Svelte, so `a < b` and `<1>` are `tag_invalid_name`.

- [#306](https://github.com/Nic-Polumeyv/teasel/pull/306) [`c4770ae`](https://github.com/Nic-Polumeyv/teasel/commit/c4770aed908507eecdb775e85fa9807f422f7820) Thanks [@Nic-Polumeyv](https://github.com/Nic-Polumeyv)! - A `this` parameter that is not first binds nothing and erases, as a first one already did

- [#315](https://github.com/Nic-Polumeyv/teasel/pull/315) [`312f8ea`](https://github.com/Nic-Polumeyv/teasel/commit/312f8eadfc8401f45807db3ed769ef1db8bea230) Thanks [@Nic-Polumeyv](https://github.com/Nic-Polumeyv)! - `f<T> @d class {}` is a comparison, as TypeScript reads it

- [#315](https://github.com/Nic-Polumeyv/teasel/pull/315) [`312f8ea`](https://github.com/Nic-Polumeyv/teasel/commit/312f8eadfc8401f45807db3ed769ef1db8bea230) Thanks [@Nic-Polumeyv](https://github.com/Nic-Polumeyv)! - `f<T>` then `+x` or `-x` on the next line is a comparison, as TypeScript reads it

- [#312](https://github.com/Nic-Polumeyv/teasel/pull/312) [`811110e`](https://github.com/Nic-Polumeyv/teasel/commit/811110e8343cada3c66b92dcec1397508b67feca) Thanks [@Nic-Polumeyv](https://github.com/Nic-Polumeyv)! - Under `errorRecovery`, a `{` among the attributes that nothing closes is skipped.

- [#268](https://github.com/Nic-Polumeyv/teasel/pull/268) [`7b35f90`](https://github.com/Nic-Polumeyv/teasel/commit/7b35f90646e60547de916bce5fd6c9fbe86591bf) Thanks [@Nic-Polumeyv](https://github.com/Nic-Polumeyv)! - A small parse is faster

- [#270](https://github.com/Nic-Polumeyv/teasel/pull/270) [`1cbc564`](https://github.com/Nic-Polumeyv/teasel/commit/1cbc564b7f59e7e73783c4d54f5b8ee033bfb8e1) Thanks [@Nic-Polumeyv](https://github.com/Nic-Polumeyv)! - Parsing is a few percent faster

- [#314](https://github.com/Nic-Polumeyv/teasel/pull/314) [`780ffb8`](https://github.com/Nic-Polumeyv/teasel/commit/780ffb869f32bf4a37b6fc87ef3788165cc104d3) Thanks [@Nic-Polumeyv](https://github.com/Nic-Polumeyv)! - A name or member inside `as`, `satisfies`, `!` or `<T>x`, in parentheses or not, is a target of any assignment or update: `(x satisfies T) += 1`, `(<T>x)++`, `[(x as T)] = o`

- [#315](https://github.com/Nic-Polumeyv/teasel/pull/315) [`312f8ea`](https://github.com/Nic-Polumeyv/teasel/commit/312f8eadfc8401f45807db3ed769ef1db8bea230) Thanks [@Nic-Polumeyv](https://github.com/Nic-Polumeyv)! - `yield <T>x`, `yield <T,>(a: T) => a` and `yield @d class {}` parse

## 0.0.24

### Patch Changes

- [#253](https://github.com/Nic-Polumeyv/teasel/pull/253) [`1ca6ebd`](https://github.com/Nic-Polumeyv/teasel/commit/1ca6ebdab4c49984c2b954b2866edf127b53a4dd) Thanks [@Nic-Polumeyv](https://github.com/Nic-Polumeyv)! - An import or export left without a value name by erasure goes with the names, as TypeScript emits without `verbatimModuleSyntax`

- [#261](https://github.com/Nic-Polumeyv/teasel/pull/261) [`6720478`](https://github.com/Nic-Polumeyv/teasel/commit/67204789cd28f5f5fc54baf10724448fbf08b363) Thanks [@Nic-Polumeyv](https://github.com/Nic-Polumeyv)! - `g.grammar` takes the definition alone: the prefixes of a host's own tags are listed in `elements.reserved`, no longer read off the grammar's name

- [#260](https://github.com/Nic-Polumeyv/teasel/pull/260) [`757db46`](https://github.com/Nic-Polumeyv/teasel/commit/757db4630701c6528d518eed3a557d478061213c) Thanks [@Nic-Polumeyv](https://github.com/Nic-Polumeyv)! - TypeScript parses faster

## 0.0.23

### Patch Changes

- [#235](https://github.com/Nic-Polumeyv/teasel/pull/235) [`d08dd45`](https://github.com/Nic-Polumeyv/teasel/commit/d08dd45ce71786a35009c25b2e5733de5dda5485) Thanks [@Nic-Polumeyv](https://github.com/Nic-Polumeyv)! - `accessor` is an error on anything but a property, or next to `readonly` or `declare`

- [#242](https://github.com/Nic-Polumeyv/teasel/pull/242) [`a439986`](https://github.com/Nic-Polumeyv/teasel/commit/a439986c3d4fd1f009282796349de875cc8a9609) Thanks [@Nic-Polumeyv](https://github.com/Nic-Polumeyv)! - An arrow parameter that is no binding fails where it stands, or at the `=>` after its list

- [#237](https://github.com/Nic-Polumeyv/teasel/pull/237) [`908c91e`](https://github.com/Nic-Polumeyv/teasel/commit/908c91e3ded6c0f281b7b2e69cafe9597758a371) Thanks [@Nic-Polumeyv](https://github.com/Nic-Polumeyv)! - `a as T: U = 1` is an error in arguments and in parameters, as in TypeScript

- [#237](https://github.com/Nic-Polumeyv/teasel/pull/237) [`908c91e`](https://github.com/Nic-Polumeyv/teasel/commit/908c91e3ded6c0f281b7b2e69cafe9597758a371) Thanks [@Nic-Polumeyv](https://github.com/Nic-Polumeyv)! - A typed rest parameter of an async arrow ends after its annotation, as without `async`

- [#242](https://github.com/Nic-Polumeyv/teasel/pull/242) [`a439986`](https://github.com/Nic-Polumeyv/teasel/commit/a439986c3d4fd1f009282796349de875cc8a9609) Thanks [@Nic-Polumeyv](https://github.com/Nic-Polumeyv)! - `async (...r, a = 1) => 1` is an error, as without `async`

- [#245](https://github.com/Nic-Polumeyv/teasel/pull/245) [`79ce96e`](https://github.com/Nic-Polumeyv/teasel/commit/79ce96e54cafdb0ce01bb399eb579c152f498324) Thanks [@Nic-Polumeyv](https://github.com/Nic-Polumeyv)! - A branch with `node` makes a node per occurrence in its block's `branches`, replacing `reopen`, and a block's node has one key order

- [#256](https://github.com/Nic-Polumeyv/teasel/pull/256) [`a47b0f1`](https://github.com/Nic-Polumeyv/teasel/commit/a47b0f17c443fc1d96cd21f5f377a4c7db7038c9) Thanks [@Nic-Polumeyv](https://github.com/Nic-Polumeyv)! - A comment past a comma leads the code after it on its line: in `f(a, /* @__PURE__ */ g())` it is `g()`'s, not `a`'s

- [#242](https://github.com/Nic-Polumeyv/teasel/pull/242) [`a439986`](https://github.com/Nic-Polumeyv/teasel/commit/a439986c3d4fd1f009282796349de875cc8a9609) Thanks [@Nic-Polumeyv](https://github.com/Nic-Polumeyv)! - `Code` no longer names `parenthesized_pattern` or `unexpected_type_annotation`, which no parse raised

- [#244](https://github.com/Nic-Polumeyv/teasel/pull/244) [`0790ae8`](https://github.com/Nic-Polumeyv/teasel/commit/0790ae8ebb7ab51f2efff83078c8e02e0aa255ba) Thanks [@Nic-Polumeyv](https://github.com/Nic-Polumeyv)! - Erasing keeps and lists a namespace whose members are `declare`d, which tsc still emits

- [#244](https://github.com/Nic-Polumeyv/teasel/pull/244) [`0790ae8`](https://github.com/Nic-Polumeyv/teasel/commit/0790ae8ebb7ab51f2efff83078c8e02e0aa255ba) Thanks [@Nic-Polumeyv](https://github.com/Nic-Polumeyv)! - Erasing drops a dotted namespace that holds only types

- [#244](https://github.com/Nic-Polumeyv/teasel/pull/244) [`0790ae8`](https://github.com/Nic-Polumeyv/teasel/commit/0790ae8ebb7ab51f2efff83078c8e02e0aa255ba) Thanks [@Nic-Polumeyv](https://github.com/Nic-Polumeyv)! - Erasing keeps an import of only types as `import {} from 'x'`, which still runs the module

- [#249](https://github.com/Nic-Polumeyv/teasel/pull/249) [`bb3d8f8`](https://github.com/Nic-Polumeyv/teasel/commit/bb3d8f83778d428e28f55e73b00a26f7b489e299) Thanks [@Nic-Polumeyv](https://github.com/Nic-Polumeyv)! - Fragments, tags, attributes, text and directive arguments have one name in every grammar

- [#242](https://github.com/Nic-Polumeyv/teasel/pull/242) [`a439986`](https://github.com/Nic-Polumeyv/teasel/commit/a439986c3d4fd1f009282796349de875cc8a9609) Thanks [@Nic-Polumeyv](https://github.com/Nic-Polumeyv)! - A generic arrow's parameter defaults may not hold `yield` or `await`, as without type parameters

- [#244](https://github.com/Nic-Polumeyv/teasel/pull/244) [`0790ae8`](https://github.com/Nic-Polumeyv/teasel/commit/0790ae8ebb7ab51f2efff83078c8e02e0aa255ba) Thanks [@Nic-Polumeyv](https://github.com/Nic-Polumeyv)! - The Linux addons load on glibc 2.28 and newer

- [#251](https://github.com/Nic-Polumeyv/teasel/pull/251) [`6c853cd`](https://github.com/Nic-Polumeyv/teasel/commit/6c853cdad964be58932008746ab11b17b51f3409) Thanks [@Nic-Polumeyv](https://github.com/Nic-Polumeyv)! - A document of a host language parses faster, and a `/` among a script tag's attributes no longer crashes the parse

- [#257](https://github.com/Nic-Polumeyv/teasel/pull/257) [`4abed5b`](https://github.com/Nic-Polumeyv/teasel/commit/4abed5b2123d850fd8b629851e4ba84a5c69c2c3) Thanks [@Nic-Polumeyv](https://github.com/Nic-Polumeyv)! - `Code` no longer lists `invalid_request`, which no parse could report

- [#236](https://github.com/Nic-Polumeyv/teasel/pull/236) [`ae49cde`](https://github.com/Nic-Polumeyv/teasel/commit/ae49cde6edeb050f86e798d1029fc4657ad8dd9d) Thanks [@Nic-Polumeyv](https://github.com/Nic-Polumeyv)! - Erasing lists a decorated accessor field before its decorators

- [#242](https://github.com/Nic-Polumeyv/teasel/pull/242) [`a439986`](https://github.com/Nic-Polumeyv/teasel/commit/a439986c3d4fd1f009282796349de875cc8a9609) Thanks [@Nic-Polumeyv](https://github.com/Nic-Polumeyv)! - A literal used as an operand reports its first `{a = 1}` or repeated `__proto__`

- [#244](https://github.com/Nic-Polumeyv/teasel/pull/244) [`0790ae8`](https://github.com/Nic-Polumeyv/teasel/commit/0790ae8ebb7ab51f2efff83078c8e02e0aa255ba) Thanks [@Nic-Polumeyv](https://github.com/Nic-Polumeyv)! - A bundle built for Node loads the native addon, and `--no-addons` falls back without a warning

- [#255](https://github.com/Nic-Polumeyv/teasel/pull/255) [`fa056c4`](https://github.com/Nic-Polumeyv/teasel/commit/fa056c4ec975d7871d39b3bd1aea6c7cfb899029) Thanks [@Nic-Polumeyv](https://github.com/Nic-Polumeyv)! - A comment is one object: the one in `comments` is the one on its node, and `parentOf` answers that node

- [#237](https://github.com/Nic-Polumeyv/teasel/pull/237) [`908c91e`](https://github.com/Nic-Polumeyv/teasel/commit/908c91e3ded6c0f281b7b2e69cafe9597758a371) Thanks [@Nic-Polumeyv](https://github.com/Nic-Polumeyv)! - `f(a?: T = 1)` fails at its colon, where TypeScript reports it

- [#237](https://github.com/Nic-Polumeyv/teasel/pull/237) [`908c91e`](https://github.com/Nic-Polumeyv/teasel/commit/908c91e3ded6c0f281b7b2e69cafe9597758a371) Thanks [@Nic-Polumeyv](https://github.com/Nic-Polumeyv)! - An arrow's optional destructured parameter is an error, as in a function with a body

- [#237](https://github.com/Nic-Polumeyv/teasel/pull/237) [`908c91e`](https://github.com/Nic-Polumeyv/teasel/commit/908c91e3ded6c0f281b7b2e69cafe9597758a371) Thanks [@Nic-Polumeyv](https://github.com/Nic-Polumeyv)! - In TypeScript, `(1 += 2)` and `f(1 += 2)` are errors, as in JavaScript

- [#248](https://github.com/Nic-Polumeyv/teasel/pull/248) [`8673cd5`](https://github.com/Nic-Polumeyv/teasel/commit/8673cd565c7619050eb5f039918e99c96f789374) Thanks [@Nic-Polumeyv](https://github.com/Nic-Polumeyv)! - `parse` and `parseAt` replace `Source`; a bad offset throws a `RangeError`

- [#242](https://github.com/Nic-Polumeyv/teasel/pull/242) [`a439986`](https://github.com/Nic-Polumeyv/teasel/commit/a439986c3d4fd1f009282796349de875cc8a9609) Thanks [@Nic-Polumeyv](https://github.com/Nic-Polumeyv)! - A later element no longer hides a pattern's error, as in `[...r, a = 1] = b`

- [#237](https://github.com/Nic-Polumeyv/teasel/pull/237) [`908c91e`](https://github.com/Nic-Polumeyv/teasel/commit/908c91e3ded6c0f281b7b2e69cafe9597758a371) Thanks [@Nic-Polumeyv](https://github.com/Nic-Polumeyv)! - A stray `: T` or `?` in a list that cannot be parameters is an unexpected token where it stands

- [#247](https://github.com/Nic-Polumeyv/teasel/pull/247) [`3dc9db5`](https://github.com/Nic-Polumeyv/teasel/commit/3dc9db52d1e4e878141bc49ba415611d9f0cfc0c) Thanks [@Nic-Polumeyv](https://github.com/Nic-Polumeyv)! - `ParseError` is gone: a syntax error throws a `SyntaxError` with the same fields

- [#244](https://github.com/Nic-Polumeyv/teasel/pull/244) [`0790ae8`](https://github.com/Nic-Polumeyv/teasel/commit/0790ae8ebb7ab51f2efff83078c8e02e0aa255ba) Thanks [@Nic-Polumeyv](https://github.com/Nic-Polumeyv)! - The WebAssembly build needs no wasm-GC or tail calls, so it runs in Safari 15 and newer

## 0.0.22

### Patch Changes

- [#233](https://github.com/Nic-Polumeyv/teasel/pull/233) [`478003d`](https://github.com/Nic-Polumeyv/teasel/commit/478003dd50eeee4493e813b73de7f3bb5d24e3b3) Thanks [@Nic-Polumeyv](https://github.com/Nic-Polumeyv)! - A get or set type member reads as TypeScript reads it: with a parameter list, across a line break

- [#230](https://github.com/Nic-Polumeyv/teasel/pull/230) [`423f23f`](https://github.com/Nic-Polumeyv/teasel/commit/423f23f380d87ed7a1657b2af278493b33fed8cf) Thanks [@Nic-Polumeyv](https://github.com/Nic-Polumeyv)! - TypeScript parameters, pattern elements, class members and decorators are read as TypeScript reads them

- [#233](https://github.com/Nic-Polumeyv/teasel/pull/233) [`478003d`](https://github.com/Nic-Polumeyv/teasel/commit/478003dd50eeee4493e813b73de7f3bb5d24e3b3) Thanks [@Nic-Polumeyv](https://github.com/Nic-Polumeyv)! - A typed or optional cast with a default, `f(a: T = 1)`, is an error, as in TypeScript

- [#221](https://github.com/Nic-Polumeyv/teasel/pull/221) [`3d390ee`](https://github.com/Nic-Polumeyv/teasel/commit/3d390ee86ff95c98a3981f80b9928c4bb3eef9bf) Thanks [@Nic-Polumeyv](https://github.com/Nic-Polumeyv)! - The Windows build no longer needs the Visual C++ redistributable

- [#229](https://github.com/Nic-Polumeyv/teasel/pull/229) [`63eee5c`](https://github.com/Nic-Polumeyv/teasel/commit/63eee5c2745e13033adf64eee8fd071b47fdaaaf) Thanks [@Nic-Polumeyv](https://github.com/Nic-Polumeyv)! - A TypeScript declaration word is a keyword only when a declaration follows it on its line

- [#224](https://github.com/Nic-Polumeyv/teasel/pull/224) [`c79ba83`](https://github.com/Nic-Polumeyv/teasel/commit/c79ba83f61e3cef090d3a511d2c5e1c822dd1261) Thanks [@Nic-Polumeyv](https://github.com/Nic-Polumeyv)! - The grammar crosses to the engine as JSON

- [#218](https://github.com/Nic-Polumeyv/teasel/pull/218) [`2b689c4`](https://github.com/Nic-Polumeyv/teasel/commit/2b689c42444ad46bda25729ba2370260fdbc99a2) Thanks [@Nic-Polumeyv](https://github.com/Nic-Polumeyv)! - A grammar is read when made, parses in the copy of the package that made it, and has no `wire`

- [#222](https://github.com/Nic-Polumeyv/teasel/pull/222) [`ac6a695`](https://github.com/Nic-Polumeyv/teasel/commit/ac6a6958db5276f3d1e267d827c89eb3a907e227) Thanks [@Nic-Polumeyv](https://github.com/Nic-Polumeyv)! - Tiny parses are a few percent faster

- [#223](https://github.com/Nic-Polumeyv/teasel/pull/223) [`212c5a4`](https://github.com/Nic-Polumeyv/teasel/commit/212c5a4b887b43bdf18e062ae330bb9af628a85c) Thanks [@Nic-Polumeyv](https://github.com/Nic-Polumeyv)! - Importing the package is 2 to 5 ms faster on Node

- [#233](https://github.com/Nic-Polumeyv/teasel/pull/233) [`478003d`](https://github.com/Nic-Polumeyv/teasel/commit/478003dd50eeee4493e813b73de7f3bb5d24e3b3) Thanks [@Nic-Polumeyv](https://github.com/Nic-Polumeyv)! - readonly, declare or a second type parameter list on a generic method is an error, as in TypeScript

- [#231](https://github.com/Nic-Polumeyv/teasel/pull/231) [`e6bfa16`](https://github.com/Nic-Polumeyv/teasel/commit/e6bfa16ef4c33e31ed2967469dded039b2c49c58) Thanks [@Nic-Polumeyv](https://github.com/Nic-Polumeyv)! - A keyword after a dot in a namespace name parses, as in `namespace chrome.debugger {}`

- [#233](https://github.com/Nic-Polumeyv/teasel/pull/233) [`478003d`](https://github.com/Nic-Polumeyv/teasel/commit/478003dd50eeee4493e813b73de7f3bb5d24e3b3) Thanks [@Nic-Polumeyv](https://github.com/Nic-Polumeyv)! - Every node of a TypeScript type has the same keys, as typescript-estree gives them

## 0.0.21

### Patch Changes

- [#215](https://github.com/Nic-Polumeyv/teasel/pull/215) [`bec8f9f`](https://github.com/Nic-Polumeyv/teasel/commit/bec8f9f38265aaf133b8011eca4fed69a783018f) Thanks [@Nic-Polumeyv](https://github.com/Nic-Polumeyv)! - Errors carry `args`, `line` and `column`; `message` is the code and its arguments, `expected '}'`

- [#216](https://github.com/Nic-Polumeyv/teasel/pull/216) [`1930058`](https://github.com/Nic-Polumeyv/teasel/commit/1930058558ee30b177d0b78378fc94f45f1c76a5) Thanks [@Nic-Polumeyv](https://github.com/Nic-Polumeyv)! - node lists are allocated at their size, so a decoded tree holds about a tenth less memory

- [#214](https://github.com/Nic-Polumeyv/teasel/pull/214) [`c2409d0`](https://github.com/Nic-Polumeyv/teasel/commit/c2409d0f5f1c9ebf48c08ac5b83d87bbe3fe5a09) Thanks [@Nic-Polumeyv](https://github.com/Nic-Polumeyv)! - `Piece<T>` is checked: a piece of one type no longer passes for another

- [#213](https://github.com/Nic-Polumeyv/teasel/pull/213) [`c5c5da6`](https://github.com/Nic-Polumeyv/teasel/commit/c5c5da69d4951b111976cdd3054914ef865b56da) Thanks [@Nic-Polumeyv](https://github.com/Nic-Polumeyv)! - WebAssembly stands in where the native build is missing or fails to load, and `require()` works

## 0.0.20

### Patch Changes

- [#211](https://github.com/Nic-Polumeyv/teasel/pull/211) [`499f9fa`](https://github.com/Nic-Polumeyv/teasel/commit/499f9faa9af10aeffdb80a9d392d43dafcd8f7ae) Thanks [@Nic-Polumeyv](https://github.com/Nic-Polumeyv)! - `locations: 'js'` puts `loc` on JavaScript nodes and comments only

## 0.0.19

### Patch Changes

- [#208](https://github.com/Nic-Polumeyv/teasel/pull/208) [`97a245a`](https://github.com/Nic-Polumeyv/teasel/commit/97a245a3eb4d6ac933444968d440346112615791) Thanks [@Nic-Polumeyv](https://github.com/Nic-Polumeyv)! - Parses build their tree faster

## 0.0.18

### Patch Changes

- [#206](https://github.com/Nic-Polumeyv/teasel/pull/206) [`fd7d5e5`](https://github.com/Nic-Polumeyv/teasel/commit/fd7d5e5a50cff6db67b6fed500002bfee0c52e3e) Thanks [@Nic-Polumeyv](https://github.com/Nic-Polumeyv)! - A BigInt literal's `value` is its `bigint` in place of `null`

- [#194](https://github.com/Nic-Polumeyv/teasel/pull/194) [`0479261`](https://github.com/Nic-Polumeyv/teasel/commit/04792619f12a151a3cc09581b7ed4999b469bb50) Thanks [@Nic-Polumeyv](https://github.com/Nic-Polumeyv)! - Sources with many recovered errors parse faster

- [#195](https://github.com/Nic-Polumeyv/teasel/pull/195) [`7be5e21`](https://github.com/Nic-Polumeyv/teasel/commit/7be5e2159a8c3def3503570195e8a55332f1fd55) Thanks [@Nic-Polumeyv](https://github.com/Nic-Polumeyv)! - A span's `loc` is ESTree's `SourceLocation` and an error's is ESTree's `Position`

- [#203](https://github.com/Nic-Polumeyv/teasel/pull/203) [`01fbf53`](https://github.com/Nic-Polumeyv/teasel/commit/01fbf534b5c86ac100d1fa2cb2807b32ddfbf686) Thanks [@Nic-Polumeyv](https://github.com/Nic-Polumeyv)! - A `Source` parsed only as a whole keeps nothing in the engine between parses

- [#200](https://github.com/Nic-Polumeyv/teasel/pull/200) [`430a903`](https://github.com/Nic-Polumeyv/teasel/commit/430a903f57e0cda5033a3831de904d6ab466bdbf) Thanks [@Nic-Polumeyv](https://github.com/Nic-Polumeyv)! - A parent or a scope's node may be a host node, and `parentOf` takes a comment

- [#199](https://github.com/Nic-Polumeyv/teasel/pull/199) [`16d6ab8`](https://github.com/Nic-Polumeyv/teasel/commit/16d6ab8c0a826d91fba603306f225d106ee12186) Thanks [@Nic-Polumeyv](https://github.com/Nic-Polumeyv)! - In TypeScript, a tagged template with type arguments in an optional chain is an error, as it is without them

- [#196](https://github.com/Nic-Polumeyv/teasel/pull/196) [`b290087`](https://github.com/Nic-Polumeyv/teasel/commit/b290087d65b7433b53b9a6693514b11a77b477ec) Thanks [@Nic-Polumeyv](https://github.com/Nic-Polumeyv)! - Recovery stays linear in a scope with many skipped statements

- [#192](https://github.com/Nic-Polumeyv/teasel/pull/192) [`0331e0d`](https://github.com/Nic-Polumeyv/teasel/commit/0331e0d0504a050c24442056f0eb21651aaa4cb1) Thanks [@Nic-Polumeyv](https://github.com/Nic-Polumeyv)! - A regular expression literal's `value` is its `RegExp` in place of `null`

- [#201](https://github.com/Nic-Polumeyv/teasel/pull/201) [`433237b`](https://github.com/Nic-Polumeyv/teasel/commit/433237b82ad01b051380aeccb70106aee1feff81) Thanks [@Nic-Polumeyv](https://github.com/Nic-Polumeyv)! - Accessor fields are `AccessorProperty`, and heritage clauses are spelled as in TS-ESTree

- [#197](https://github.com/Nic-Polumeyv/teasel/pull/197) [`1884d5c`](https://github.com/Nic-Polumeyv/teasel/commit/1884d5cdf12f2426196db1bfdf7cf1eebdd431b3) Thanks [@Nic-Polumeyv](https://github.com/Nic-Polumeyv)! - Under error recovery, exporting a name that is never declared is listed in `errors` instead of thrown

- [#202](https://github.com/Nic-Polumeyv/teasel/pull/202) [`9153e2d`](https://github.com/Nic-Polumeyv/teasel/commit/9153e2d4330ea53639d266c8ac1c1867deb9cafc) Thanks [@Nic-Polumeyv](https://github.com/Nic-Polumeyv)! - A `Source` still alive when its worker thread exits no longer leaks the engine's copy of its text

## 0.0.17

### Patch Changes

- [#185](https://github.com/Nic-Polumeyv/teasel/pull/185) [`ea73835`](https://github.com/Nic-Polumeyv/teasel/commit/ea7383548060883893580d50f636744ec9bcd271) Thanks [@Nic-Polumeyv](https://github.com/Nic-Polumeyv)! - Bundling the WebAssembly build for a browser no longer fails on `node:fs/promises`

- [#171](https://github.com/Nic-Polumeyv/teasel/pull/171) [`4834ac4`](https://github.com/Nic-Polumeyv/teasel/commit/4834ac46a6c204abf7ec77724e75f0e09f92b6db) Thanks [@Nic-Polumeyv](https://github.com/Nic-Polumeyv)! - `js.children`, `css.children` and a grammar's `children` name, for every node type, the fields that hold nodes

- [#156](https://github.com/Nic-Polumeyv/teasel/pull/156) [`24a7736`](https://github.com/Nic-Polumeyv/teasel/commit/24a7736bd5845e9f41c597fa669efffde2909edb) Thanks [@Nic-Polumeyv](https://github.com/Nic-Polumeyv)! - Deeply nested CSS reports `nesting_depth` instead of overflowing the stack.

- [#190](https://github.com/Nic-Polumeyv/teasel/pull/190) [`b38c182`](https://github.com/Nic-Polumeyv/teasel/commit/b38c182a8f524489e8ec94aa3eed5e19cb1ed6dd) Thanks [@Nic-Polumeyv](https://github.com/Nic-Polumeyv)! - `source.parse` takes `js`, one of its pieces such as `js.expression`, or a grammar itself, in place of a `Plan`

- [#191](https://github.com/Nic-Polumeyv/teasel/pull/191) [`12bcded`](https://github.com/Nic-Polumeyv/teasel/commit/12bcded8b81021e29e0f0484ffdfc88d3f10211b) Thanks [@Nic-Polumeyv](https://github.com/Nic-Polumeyv)! - A grammar's blocks and tags spell their own markers, in place of `delimiters` and `sigils`

- [#171](https://github.com/Nic-Polumeyv/teasel/pull/171) [`4834ac4`](https://github.com/Nic-Polumeyv/teasel/commit/4834ac46a6c204abf7ec77724e75f0e09f92b6db) Thanks [@Nic-Polumeyv](https://github.com/Nic-Polumeyv)! - An unfinished type parameter list on a snippet no longer panics under error recovery

- [#156](https://github.com/Nic-Polumeyv/teasel/pull/156) [`24a7736`](https://github.com/Nic-Polumeyv/teasel/commit/24a7736bd5845e9f41c597fa669efffde2909edb) Thanks [@Nic-Polumeyv](https://github.com/Nic-Polumeyv)! - `source.parse(css)` reads the whole source as a CSS stylesheet

- [#181](https://github.com/Nic-Polumeyv/teasel/pull/181) [`693dee6`](https://github.com/Nic-Polumeyv/teasel/commit/693dee6d347eee2408f576d9805ba0bdce52a9b0) Thanks [@Nic-Polumeyv](https://github.com/Nic-Polumeyv)! - A grammar is a typed definition made with `@teasel/parser/grammar`, no longer text

- [#188](https://github.com/Nic-Polumeyv/teasel/pull/188) [`cb6541d`](https://github.com/Nic-Polumeyv/teasel/commit/cb6541d59100c185c079f5371eee10d9dc034dde) Thanks [@Nic-Polumeyv](https://github.com/Nic-Polumeyv)! - A grammar's delimiters, block and tag names, `outside` attribute, declaration field and reopen flags are read as written

## 0.0.16

### Patch Changes

- [#169](https://github.com/Nic-Polumeyv/teasel/pull/169) [`6866633`](https://github.com/Nic-Polumeyv/teasel/commit/68666336fd987c92ec76600133b883dd4af379eb) Thanks [@Nic-Polumeyv](https://github.com/Nic-Polumeyv)! - The `decorators` option is gone: every placement either dialect allows is read

- [#180](https://github.com/Nic-Polumeyv/teasel/pull/180) [`5f29215`](https://github.com/Nic-Polumeyv/teasel/commit/5f2921507d5dd72dcac4b6fb24608f6f4efbe256) Thanks [@Nic-Polumeyv](https://github.com/Nic-Polumeyv)! - `HostNode`'s `start` and `end` are optional, since the node a grammar wraps children in has no span

- [#174](https://github.com/Nic-Polumeyv/teasel/pull/174) [`8407f91`](https://github.com/Nic-Polumeyv/teasel/commit/8407f91ab8fed7651b6b1dd1c34f22e85357f4c3) Thanks [@Nic-Polumeyv](https://github.com/Nic-Polumeyv)! - `let`, `using` and `async` look ahead by token: an HTML comment or an escape no longer misleads them

- [#179](https://github.com/Nic-Polumeyv/teasel/pull/179) [`0d15fd2`](https://github.com/Nic-Polumeyv/teasel/commit/0d15fd2c998c7f1cd73dd4583f3febb7edd5dab5) Thanks [@Nic-Polumeyv](https://github.com/Nic-Polumeyv)! - Thrown errors are instances of `ParseError`, a class that extends `SyntaxError`

- [#180](https://github.com/Nic-Polumeyv/teasel/pull/180) [`5f29215`](https://github.com/Nic-Polumeyv/teasel/commit/5f2921507d5dd72dcac4b6fb24608f6f4efbe256) Thanks [@Nic-Polumeyv](https://github.com/Nic-Polumeyv)! - A tag leaves an unread entry null, as a block does, unless the grammar writes `field?=`

- [#182](https://github.com/Nic-Polumeyv/teasel/pull/182) [`e25e28d`](https://github.com/Nic-Polumeyv/teasel/commit/e25e28dcc03bd6a3a74ff6e75ae3269f6664a3eb) Thanks [@Nic-Polumeyv](https://github.com/Nic-Polumeyv)! - Documents with many `{…}` expressions parse faster

## 0.0.15

### Patch Changes

- [#168](https://github.com/Nic-Polumeyv/teasel/pull/168) [`148339c`](https://github.com/Nic-Polumeyv/teasel/commit/148339c02b968f08b13390cbfaa9e0c06ee6f726) Thanks [@Nic-Polumeyv](https://github.com/Nic-Polumeyv)! - Nested generic and ternary arrows parse in linear time in TypeScript, and `a ? (b) : c => d` parses

- [#165](https://github.com/Nic-Polumeyv/teasel/pull/165) [`592d9f2`](https://github.com/Nic-Polumeyv/teasel/commit/592d9f2d2d600c9e05c444965b612a346813634b) Thanks [@Nic-Polumeyv](https://github.com/Nic-Polumeyv)! - A panic in the native addon throws an error instead of ending the process

- [#161](https://github.com/Nic-Polumeyv/teasel/pull/161) [`54e79dc`](https://github.com/Nic-Polumeyv/teasel/commit/54e79dca9d17b67cdd6f39ad2d7319e439baa97c) Thanks [@Nic-Polumeyv](https://github.com/Nic-Polumeyv)! - TypeScript getter and setter signatures report their own parameter-count message

- [#164](https://github.com/Nic-Polumeyv/teasel/pull/164) [`cb4b320`](https://github.com/Nic-Polumeyv/teasel/commit/cb4b320c5aaa73ab7286cf300057de1817d0bc18) Thanks [@Nic-Polumeyv](https://github.com/Nic-Polumeyv)! - The native addon's buffers are owned by the JavaScript engine instead of external memory

- [#166](https://github.com/Nic-Polumeyv/teasel/pull/166) [`2e74d42`](https://github.com/Nic-Polumeyv/teasel/commit/2e74d42e4075992c9b6e87d9eb41be642cd5d909) Thanks [@Nic-Polumeyv](https://github.com/Nic-Polumeyv)! - After the WebAssembly engine panics, earlier sources and plans keep working

- [#167](https://github.com/Nic-Polumeyv/teasel/pull/167) [`a124243`](https://github.com/Nic-Polumeyv/teasel/commit/a124243d7d20450b459387a11ecb5052a427abd8) Thanks [@Nic-Polumeyv](https://github.com/Nic-Polumeyv)! - On Windows the native addon finds Node-API in libnode.dll too, and refuses to load without it

## 0.0.14

### Patch Changes

- [#148](https://github.com/Nic-Polumeyv/teasel/pull/148) [`bcd2fef`](https://github.com/Nic-Polumeyv/teasel/commit/bcd2fefc82645bcd20ebe2d404641797795dc74d) Thanks [@Nic-Polumeyv](https://github.com/Nic-Polumeyv)! - Input nested too deeply is a `nesting_depth` error instead of a crash.

- [#147](https://github.com/Nic-Polumeyv/teasel/pull/147) [`e4135bc`](https://github.com/Nic-Polumeyv/teasel/commit/e4135bca94771e41565b5aaf56da048b1025c439) Thanks [@Nic-Polumeyv](https://github.com/Nic-Polumeyv)! - Fixes `"use strict"` detection before an operator on the next line, and slow parsing of many lone surrogate escapes.

- [#149](https://github.com/Nic-Polumeyv/teasel/pull/149) [`e5a2cd5`](https://github.com/Nic-Polumeyv/teasel/commit/e5a2cd5acfe4d9cf14216d620eda299eca49ffd4) Thanks [@Nic-Polumeyv](https://github.com/Nic-Polumeyv)! - Under `errorRecovery`, a skipped statement no longer leaves its declarations behind.

- [#153](https://github.com/Nic-Polumeyv/teasel/pull/153) [`04402ae`](https://github.com/Nic-Polumeyv/teasel/commit/04402ae47d59223bf0c9904336e78fd18359b9b4) Thanks [@Nic-Polumeyv](https://github.com/Nic-Polumeyv)! - Under `errorRecovery`, a skipped statement no longer leaves its exports behind.

- [#155](https://github.com/Nic-Polumeyv/teasel/pull/155) [`bc2c6da`](https://github.com/Nic-Polumeyv/teasel/commit/bc2c6da3940a46226262da9991e57390440519ee) Thanks [@Nic-Polumeyv](https://github.com/Nic-Polumeyv)! - `"use strict"` after a hashbang or an HTML-like comment makes the code strict.

## 0.0.13

### Patch Changes

- [#143](https://github.com/Nic-Polumeyv/teasel/pull/143) [`e98c6ae`](https://github.com/Nic-Polumeyv/teasel/commit/e98c6aea85f66632b70ffa3428218bbe4290a029) Thanks [@Nic-Polumeyv](https://github.com/Nic-Polumeyv)! - In a host grammar, the optional groups after an `expression` are tried in the order the form writes them: with `[ as context=pattern ] [ , index?=identifier ]`, `{#each a, b as x}` reads the sequence `a, b`, where the comma ended the expression before and the document was refused.

## 0.0.12

### Patch Changes

- [#139](https://github.com/Nic-Polumeyv/teasel/pull/139) [`a24282b`](https://github.com/Nic-Polumeyv/teasel/commit/a24282b2c6297afa381f40023fb1cdd737200f37) Thanks [@Nic-Polumeyv](https://github.com/Nic-Polumeyv)! - `ParseError.code` is the type `Code`, every code the engine reports, so a comparison against one is checked; a grammar that cannot be read throws an `Error` naming the line on both engines.

- [#141](https://github.com/Nic-Polumeyv/teasel/pull/141) [`69fb038`](https://github.com/Nic-Polumeyv/teasel/commit/69fb0389dc33da21406ef3b1e03689bb4a672450) Thanks [@Nic-Polumeyv](https://github.com/Nic-Polumeyv)! - A lone surrogate escape in a string or template, `'\ud83d'`, is the code unit it names in `value` and `cooked`, as JavaScript keeps it, where it was U+FFFD; an import or export name holding one is the syntax error `lone_surrogate_in_module_name`.

## 0.0.11

### Patch Changes

- [#134](https://github.com/Nic-Polumeyv/teasel/pull/134) [`580447e`](https://github.com/Nic-Polumeyv/teasel/commit/580447e144e03e2d1c5f1494ddccbd2d3f0ff481) Thanks [@Nic-Polumeyv](https://github.com/Nic-Polumeyv)! - One entry: `Source`, `parentOf`, `scopeOf`, `referenceOf` and the types come from one module, which takes the native engine where Node loads addons and the WebAssembly one everywhere else. The `engine` export and the `@teasel/parser/wasm` subpath are gone; `node --no-addons` is the way to the WebAssembly engine on Node.

- [#134](https://github.com/Nic-Polumeyv/teasel/pull/134) [`580447e`](https://github.com/Nic-Polumeyv/teasel/commit/580447e144e03e2d1c5f1494ddccbd2d3f0ff481) Thanks [@Nic-Polumeyv](https://github.com/Nic-Polumeyv)! - A musl Linux is told there is no native build for it, with `node --no-addons` as the way out, instead of a module-not-found for the glibc package.

- [#134](https://github.com/Nic-Polumeyv/teasel/pull/134) [`580447e`](https://github.com/Nic-Polumeyv/teasel/commit/580447e144e03e2d1c5f1494ddccbd2d3f0ff481) Thanks [@Nic-Polumeyv](https://github.com/Nic-Polumeyv)! - Node 22.17 is the floor.

- [#136](https://github.com/Nic-Polumeyv/teasel/pull/136) [`4d33f8c`](https://github.com/Nic-Polumeyv/teasel/commit/4d33f8c1a20aa6cdcb16ad87a40e3850494328af) Thanks [@Nic-Polumeyv](https://github.com/Nic-Polumeyv)! - One rule for every parse: `source.parse(plan, at)`. `Plan.program`, `Plan.expression`, `Plan.pattern`, `Plan.params`, `Plan.statement` and `Plan.typeParameters` are what to read, `until(...tokens)` ends one where the host's own tokens follow, and `new Plan(grammar)` reads the whole source as a document of a host language. `at` is an offset or `[start, end]`. The entry strings, `stopAt`, `end` and the `host` option are gone; `Source` has no type parameter, a plan carries what its parse answers with.

- [#135](https://github.com/Nic-Polumeyv/teasel/pull/135) [`6b24df7`](https://github.com/Nic-Polumeyv/teasel/commit/6b24df787acb92d42ceefdd6a82c5e71e9864bdf) Thanks [@Nic-Polumeyv](https://github.com/Nic-Polumeyv)! - The answer is built from the parser's own tree, read in place, without a second pass that encoded it first: a parse to ESTree is 15 to 30% faster on sources of tens of kilobytes, about 10% on a host's documents, and a little on small expressions. The first parse of a process costs a few milliseconds more than before: the reader builds itself for the kinds of node it meets, once.

- [#133](https://github.com/Nic-Polumeyv/teasel/pull/133) [`654521a`](https://github.com/Nic-Polumeyv/teasel/commit/654521a2641ecea51b4646cb7a896cf734be780e) Thanks [@Nic-Polumeyv](https://github.com/Nic-Polumeyv)! - The `plan` entry is gone: it authored a host format nothing consumed yet.

- [#137](https://github.com/Nic-Polumeyv/teasel/pull/137) [`e2838e6`](https://github.com/Nic-Polumeyv/teasel/commit/e2838e63c52296d9ceb0a7c902582272ca89cc97) Thanks [@Nic-Polumeyv](https://github.com/Nic-Polumeyv)! - A block clause given twice, `{:then}` after `{:then}` say, no longer answers with the field twice when errors are recovered from; the error is listed as before.

- [#138](https://github.com/Nic-Polumeyv/teasel/pull/138) [`a3caae8`](https://github.com/Nic-Polumeyv/teasel/commit/a3caae8b31064086bdd1146e008179891f1f1135) Thanks [@Nic-Polumeyv](https://github.com/Nic-Polumeyv)! - TypeScript that the compiler accepts and the parser refused: `var` inside a namespace, `declare global` or `declare module` body no longer clashes with the name outside it; `const` on a type parameter of a class, a function type or a call, construct or method signature; an optional binding pattern in a signature without a body; a value declared with the name of a type-only import; an export of what a `declare global` block declares; `arguments` as a parameter name in a type inside a namespace; `declare function eval`.

- [#130](https://github.com/Nic-Polumeyv/teasel/pull/130) [`424c30b`](https://github.com/Nic-Polumeyv/teasel/commit/424c30bb748ab65bd4ff93f2915aa95d6cf2f8f7) Thanks [@Nic-Polumeyv](https://github.com/Nic-Polumeyv)! - The package is written in TypeScript: `node.d.ts`, `wasm.d.ts` and the declarations under `lib/` are emitted from the sources, in place of a hand-written `types.d.ts`. Entry points are unchanged.

## 0.0.10

### Patch Changes

- [#119](https://github.com/Nic-Polumeyv/teasel/pull/119) [`3da7c46`](https://github.com/Nic-Polumeyv/teasel/commit/3da7c4697491c9ab242b908c67e3e187eda54736) Thanks [@Nic-Polumeyv](https://github.com/Nic-Polumeyv)! - a binding is the reference its declaring identifier makes: `referenceOf(id)` answers with it, `referenceOf(id).binding` answers for every identifier, and `bindingOf` is gone; a binding says `write` when its declaration binds a value, and a name declared again is a reference with `declares: true`

## 0.0.9

### Patch Changes

- [#108](https://github.com/Nic-Polumeyv/teasel/pull/108) [`30c3327`](https://github.com/Nic-Polumeyv/teasel/commit/30c332726bfb1309e1e0cc15ef4c29d09cf09629) Thanks [@Nic-Polumeyv](https://github.com/Nic-Polumeyv)! - every parse goes to the engine: the JavaScript-side bare identifier shortcut and the `isIdentifierStart` / `isIdentifierChar` exports are gone, the engine's own tables are the only ones

- [#109](https://github.com/Nic-Polumeyv/teasel/pull/109) [`e904126`](https://github.com/Nic-Polumeyv/teasel/commit/e9041264e5c14aaef20eacb2d424133b528e5ca1) Thanks [@Nic-Polumeyv](https://github.com/Nic-Polumeyv)! - less fixed cost per parse: the pooled tree is boxed instead of moved by value through the parser, and the interner clears the slots it used instead of its whole table; an empty parse 432 → 274 ns, and 835 → 285 ns after a large parse on the same thread

- [#111](https://github.com/Nic-Polumeyv/teasel/pull/111) [`25394c6`](https://github.com/Nic-Polumeyv/teasel/commit/25394c602027841eae9219113ab2daa23239de53) Thanks [@Nic-Polumeyv](https://github.com/Nic-Polumeyv)! - the options cross as one flag word instead of their names, at creation

- [#97](https://github.com/Nic-Polumeyv/teasel/pull/97) [`c32e8cf`](https://github.com/Nic-Polumeyv/teasel/commit/c32e8cf86e24552ec91c2fa1573abda0f4ae4fb0) Thanks [@Nic-Polumeyv](https://github.com/Nic-Polumeyv)! - identifier checks answer false above U+10FFFF; a plan whose recursion precedes a failing test, or whose region parent cycles through its own iterator, fails to load; a token that begins with skipped whitespace no longer proves a choice disjoint

- [`0f42351`](https://github.com/Nic-Polumeyv/teasel/commit/0f42351723f05701f1200d57530fc3f435ea684f) - the addon is built without unwinding tables and the wasm module goes through wasm-opt: 4% and 17% smaller, same speed

## 0.0.8

### Patch Changes

- [#94](https://github.com/Nic-Polumeyv/teasel/pull/94) [`e6c072e`](https://github.com/Nic-Polumeyv/teasel/commit/e6c072e9bd2e98730dfb50669b4e5a66c400352e) Thanks [@Nic-Polumeyv](https://github.com/Nic-Polumeyv)! - non-ASCII identifier characters are looked up in a three-level bitmap trie instead of a binary search over ranges: 2.4x faster in the lexer, 1.7x in the package's own identifier check, and the tables are smaller

- [#89](https://github.com/Nic-Polumeyv/teasel/pull/89) [`4ff3ce6`](https://github.com/Nic-Polumeyv/teasel/commit/4ff3ce60a249a3fe867d32a2a9f4837e2299c576) Thanks [@Nic-Polumeyv](https://github.com/Nic-Polumeyv)! - a node's comments and its root are found through a bit per node, so the nodes without cost no hash

## 0.0.7

### Patch Changes

- [#86](https://github.com/Nic-Polumeyv/teasel/pull/86) [`c4a03e1`](https://github.com/Nic-Polumeyv/teasel/commit/c4a03e1eccf1fa4b816e69f8182bd0050b723a2c) Thanks [@Nic-Polumeyv](https://github.com/Nic-Polumeyv)! - the stream's constant strings are numbered at compile time, so writing a node no longer hashes its type and keys

- [#88](https://github.com/Nic-Polumeyv/teasel/pull/88) [`dbb6669`](https://github.com/Nic-Polumeyv/teasel/commit/dbb6669721baa05d2f543ea64ef185d6acb08fa6) Thanks [@Nic-Polumeyv](https://github.com/Nic-Polumeyv)! - a shape hit compares its record inline instead of through bcmp

## 0.0.6

### Patch Changes

- [#83](https://github.com/Nic-Polumeyv/teasel/pull/83) [`d2350e6`](https://github.com/Nic-Polumeyv/teasel/commit/d2350e694091fad9db88781aead746bfeb08b1df) Thanks [@Nic-Polumeyv](https://github.com/Nic-Polumeyv)! - named character references that stand for two code points, like `&nvlt;`, decode to both

- [#82](https://github.com/Nic-Polumeyv/teasel/pull/82) [`809f31b`](https://github.com/Nic-Polumeyv/teasel/commit/809f31bf17f02c40a1b7bb2fbc12e2fcb71558d0) Thanks [@Nic-Polumeyv](https://github.com/Nic-Polumeyv)! - a word both the host and TypeScript read, `as` before an each block's context, is the host's at its last use, so `xs as T[] || [] as item` parses as it does upstream; a host identifier cannot be a reserved word; an identifier list cannot end in a comma; a grammar whose body declares a field no entry reads fails to load

- [#84](https://github.com/Nic-Polumeyv/teasel/pull/84) [`3830814`](https://github.com/Nic-Polumeyv/teasel/commit/3830814c3c42028c1ef1e2814b6680a3f0a8be61) Thanks [@Nic-Polumeyv](https://github.com/Nic-Polumeyv)! - named character references resolve through a hash index built at compile time; a `&word` with no `;` no longer tries every length

- [#80](https://github.com/Nic-Polumeyv/teasel/pull/80) [`c5aff2d`](https://github.com/Nic-Polumeyv/teasel/commit/c5aff2db0395d47e7cb71952b24dea9fc8bafca2) Thanks [@Nic-Polumeyv](https://github.com/Nic-Polumeyv)! - the interner keeps each string's hash beside its id, so a lookup touches one line before it reads the text

## 0.0.5

### Patch Changes

- [#73](https://github.com/Nic-Polumeyv/teasel/pull/73) [`5686d36`](https://github.com/Nic-Polumeyv/teasel/commit/5686d36b7826e393e1a9c83b83f4fff490188213) Thanks [@Nic-Polumeyv](https://github.com/Nic-Polumeyv)! - a host's own nodes carry no comments, those stay in the list; a comment between a JavaScript node and the host's next syntax trails the node only over blanks, commas and closing parens, so what follows a parenthesis leads the next node

- [#77](https://github.com/Nic-Polumeyv/teasel/pull/77) [`0f324ad`](https://github.com/Nic-Polumeyv/teasel/commit/0f324adf06d37098f2d4dee4583999b06c82d997) Thanks [@Nic-Polumeyv](https://github.com/Nic-Polumeyv)! - a host document parses with almost no allocation: the grammar knows what follows each entry before any document is read, a host node's fields are a slice, frames and body groups borrow their buffers, attribute keys are interned, and the scope walk keeps its group stacks

- [#75](https://github.com/Nic-Polumeyv/teasel/pull/75) [`993e232`](https://github.com/Nic-Polumeyv/teasel/commit/993e2326dd63dc7b4ab12b7447de48349929cbc8) Thanks [@Nic-Polumeyv](https://github.com/Nic-Polumeyv)! - the wasm build answers a panic with an error like the native one, instead of trapping the instance for every later parse

- [#78](https://github.com/Nic-Polumeyv/teasel/pull/78) [`5321ab8`](https://github.com/Nic-Polumeyv/teasel/commit/5321ab82367eab559c21444b825017b137f10c38) Thanks [@Nic-Polumeyv](https://github.com/Nic-Polumeyv)! - a node is 32 bytes instead of 40 and an optional node id four: node ids keep a niche, number values sit beside the tree, and an export of a declaration is its own kind; the writer owns its constant and shape numbering instead of a thread-local, and parenthesized nodes are a bitset

- [#76](https://github.com/Nic-Polumeyv/teasel/pull/76) [`abba63c`](https://github.com/Nic-Polumeyv/teasel/commit/abba63c2015514f3305eef40c96e2c1d69aeec54) Thanks [@Nic-Polumeyv](https://github.com/Nic-Polumeyv)! - a parse allocates almost nothing after the first: list buffers, parameter names, the regular expression validator's state and the comment attachments travel with the tree, and numbers are written without a heap string

## 0.0.4

### Patch Changes

- [#71](https://github.com/Nic-Polumeyv/teasel/pull/71) [`eccfba8`](https://github.com/Nic-Polumeyv/teasel/commit/eccfba852bfeb50d7a994a5ebdcbc1307ed00f8d) Thanks [@Nic-Polumeyv](https://github.com/Nic-Polumeyv)! - a function's own `arguments` binding is declared while its piece of the document is read, so a root's tables list it again as they did before 0.0.3

## 0.0.3

### Patch Changes

- [#64](https://github.com/Nic-Polumeyv/teasel/pull/64) [`de63819`](https://github.com/Nic-Polumeyv/teasel/commit/de638194cd1c7286ed4a97fe45d576c570661824) Thanks [@Nic-Polumeyv](https://github.com/Nic-Polumeyv)! - scope analysis keeps its working storage between parses: a request with scopes makes half the allocations it did, none per declaration

- [#69](https://github.com/Nic-Polumeyv/teasel/pull/69) [`91ff5fc`](https://github.com/Nic-Polumeyv/teasel/commit/91ff5fc2522c677ee01d26581c858d45f157b3bc) Thanks [@Nic-Polumeyv](https://github.com/Nic-Polumeyv)! - a regular expression with a thousand groups side by side is valid, only nesting counts; a `>` inside a quoted attribute no longer ends the script tag for the TypeScript check; a parameter default's `arguments` is the function's own while the body keeps what it declares; the shortcut follows the options the source was prepared with, an inherited name is not an entry, and a cut inside an astral character goes to the engine

- [#70](https://github.com/Nic-Polumeyv/teasel/pull/70) [`0e886f3`](https://github.com/Nic-Polumeyv/teasel/commit/0e886f39371c63ae162a62fc2f6634743efa00a9) Thanks [@Nic-Polumeyv](https://github.com/Nic-Polumeyv)! - scope analysis declares first and resolves after: a namespace's blocks share what they export and keep the rest to themselves, a parameter default sees past what the body declares without a position check, and a type-only `import X = require()` binds nothing

- [#67](https://github.com/Nic-Polumeyv/teasel/pull/67) [`1da73a7`](https://github.com/Nic-Polumeyv/teasel/commit/1da73a763f3c6233a166b4c135e62fda4d957f49) Thanks [@Nic-Polumeyv](https://github.com/Nic-Polumeyv)! - scope analysis no longer lets one large scope's room spread to every small scope across parses of differing shapes

- [#68](https://github.com/Nic-Polumeyv/teasel/pull/68) [`b8e00ce`](https://github.com/Nic-Polumeyv/teasel/commit/b8e00ceadab407838ac9b033a461f901487659b4) Thanks [@Nic-Polumeyv](https://github.com/Nic-Polumeyv)! - unfinished input under recovery is an answer, never a panic: an attribute cut at its quote, an unterminated comment among attributes, an unclosed string where a directive could be, a handler that fails on its first character; a handler that is not one expression is read as statements without recovery standing in first; on wasm a panic no longer takes every later parse with it, the engine starts over and the sources it held say so

- [#63](https://github.com/Nic-Polumeyv/teasel/pull/63) [`349a761`](https://github.com/Nic-Polumeyv/teasel/commit/349a7615f7f218b3a1f9e6ea5216948fdbd68559) Thanks [@Nic-Polumeyv](https://github.com/Nic-Polumeyv)! - what a failed speculative parse built is forgotten, so a long list of TypeScript comparisons no longer trips the tree-size limit; the bare-identifier shortcut answers as the engine does for `x : T`, `eval`, `arguments`, a cut at the start, and lines ended by `\r`, U+2028 or U+2029

## 0.0.2

### Patch Changes

- [#61](https://github.com/Nic-Polumeyv/teasel/pull/61) [`f331c0a`](https://github.com/Nic-Polumeyv/teasel/commit/f331c0a0af0f0022cde2a94fe5dec299dd91126d) Thanks [@Nic-Polumeyv](https://github.com/Nic-Polumeyv)! - a source is disposable: `[Symbol.dispose]()` in place of `free()`, so `using source = new Source(text)` releases what the engine holds at the end of the block

- [#61](https://github.com/Nic-Polumeyv/teasel/pull/61) [`f331c0a`](https://github.com/Nic-Polumeyv/teasel/commit/f331c0a0af0f0022cde2a94fe5dec299dd91126d) Thanks [@Nic-Polumeyv](https://github.com/Nic-Polumeyv)! - the addon talks to Node-API itself, over a handle, as the WebAssembly module does: a source is a plain external value, and a small expression parses 15 to 22 percent faster

- [#61](https://github.com/Nic-Polumeyv/teasel/pull/61) [`f331c0a`](https://github.com/Nic-Polumeyv/teasel/commit/f331c0a0af0f0022cde2a94fe5dec299dd91126d) Thanks [@Nic-Polumeyv](https://github.com/Nic-Polumeyv)! - the addon is built, loaded and released by the package's own scripts

- [#61](https://github.com/Nic-Polumeyv/teasel/pull/61) [`f331c0a`](https://github.com/Nic-Polumeyv/teasel/commit/f331c0a0af0f0022cde2a94fe5dec299dd91126d) Thanks [@Nic-Polumeyv](https://github.com/Nic-Polumeyv)! - the answer is written where its reader looks: one allocation per parse instead of fifteen, and nothing copied
