use laravel::model::model;

#[model]
pub struct Cuenta {
    pub id: i64,
    pub codigo: String,
    pub nombre: String,
    pub tipo: String,
}
