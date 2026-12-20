function* g(x: unknown, d: any) {
	yield <number>x;
	yield <T,>(a: T) => a;
	const a = yield <string>x, b = 1;
	yield @d class {};
	yield
	<number>x;
}
