let x: any, o: any;
(x satisfies number) += 1;
(x satisfies number)++;
++(<number>x);
(<number>x) -= 1;
(x.y satisfies number) **= 2;
[x satisfies number, <number>o] = o;
