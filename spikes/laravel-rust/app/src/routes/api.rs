use laravel::prelude::*;

use crate::http::handlers::cuentas;

pub fn routes(route: &mut Router) {
    route.get("/cuentas", cuentas::index);
    route.post("/cuentas", cuentas::store);
    route.get("/cuentas/{cuenta}", cuentas::show);
    route.put("/cuentas/{cuenta}", cuentas::update);
    route.delete("/cuentas/{cuenta}", cuentas::destroy);
}
