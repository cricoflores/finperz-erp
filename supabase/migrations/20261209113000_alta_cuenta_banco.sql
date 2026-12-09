-- R1-A5 (#105): habilita el alta de cuentas de tipo banco bajo 1.1.01.03
-- reutilizando el catálogo public.tipos_cuenta y el alta por tipo de A4 (#100).

update public.tipos_cuenta
set activo = true,
    ronda = 'R1'
where codigo = 'bancos';
