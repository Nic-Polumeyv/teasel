function f(a: number, this: void) {}
class C {
	m(a: number, this: C, b = a) {}
}
const g = function (a: number, this: void) {};
