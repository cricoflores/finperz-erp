use laravel::http::{Created, NoContent};
use laravel::model::{create, update};
use laravel::prelude::*;

use crate::models::Cuenta;

#[laravel::input(fills = Cuenta)]
#[validate(anyone)]
pub struct StoreCuenta {
    #[validate(required, max_length(20), unique(Cuenta::codigo))]
    pub codigo: String,
    #[validate(required, max_length(120))]
    pub nombre: String,
    #[validate(required, one_of(["caja", "banco", "inversion"]))]
    pub tipo: String,
}

#[laravel::input(fills = Cuenta)]
#[validate(anyone)]
pub struct UpdateCuenta {
    #[validate(required, max_length(20), unique(Cuenta::codigo, ignore = route("cuenta")))]
    pub codigo: String,
    #[validate(required, max_length(120))]
    pub nombre: String,
    #[validate(required, one_of(["caja", "banco", "inversion"]))]
    pub tipo: String,
}

pub async fn index() -> laravel::Result<Json<Vec<Cuenta>>> {
    let cuentas = Cuenta::query().order_by(Cuenta::codigo).get().await?;

    Ok(Json(cuentas))
}

pub async fn store(Valid(input): Valid<StoreCuenta>) -> laravel::Result<Created<Cuenta>> {
    let cuenta = create!(Cuenta { ..input }).await?;

    Ok(Created(cuenta))
}

pub async fn show(cuenta: Cuenta) -> Json<Cuenta> {
    Json(cuenta)
}

pub async fn update(cuenta: Cuenta, Valid(input): Valid<UpdateCuenta>) -> laravel::Result<Json<Cuenta>> {
    let mut cuenta = cuenta;
    update!(cuenta { ..input }).await?;

    Ok(Json(cuenta))
}

pub async fn destroy(cuenta: Cuenta) -> laravel::Result<NoContent> {
    cuenta.delete().await?;

    Ok(NoContent)
}
