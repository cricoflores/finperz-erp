use laravel::db::Transaction;

pub async fn migrate(tx: &mut Transaction<'_>) -> laravel::Result<()> {
    tx.schema()
        .create("cuentas", |table| {
            table.id();
            table.string("codigo").unique();
            table.string("nombre");
            table.string("tipo");
        })
        .await
}
