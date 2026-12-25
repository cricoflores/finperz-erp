use laravel::testing::prelude::*;
use serde_json::json;

#[laravel::test]
async fn cuentas_crud_y_validacion(app: Application) -> laravel::Result<()> {
    app.get("/api/cuentas").await.assert_ok().assert_exact_json(json!([]));

    let creada = app
        .post("/api/cuentas")
        .json(json!({ "codigo": "CAJA-01", "nombre": "Caja Ejemplo", "tipo": "caja" }))
        .await;
    creada.assert_created().assert_json_path("codigo", "CAJA-01");
    let id = creada.json()["id"].as_i64().expect("id de la cuenta creada");

    app.post("/api/cuentas")
        .json(json!({ "codigo": "CAJA-01", "nombre": "Repetida Ejemplo", "tipo": "caja" }))
        .await
        .assert_invalid(&["codigo"]);
    app.post("/api/cuentas")
        .json(json!({ "codigo": "", "nombre": "", "tipo": "cheque" }))
        .await
        .assert_invalid(&["codigo", "nombre", "tipo"]);

    let segunda = app
        .post("/api/cuentas")
        .json(json!({ "codigo": "BANCO-02", "nombre": "Banco Ejemplo", "tipo": "banco" }))
        .await;
    segunda.assert_created().assert_json_path("codigo", "BANCO-02");
    let segundo_id = segunda.json()["id"].as_i64().expect("id de la segunda cuenta");

    app.get("/api/cuentas")
        .await
        .assert_ok()
        .assert_json(json!([
            { "codigo": "BANCO-02", "nombre": "Banco Ejemplo", "tipo": "banco" },
            { "codigo": "CAJA-01", "nombre": "Caja Ejemplo", "tipo": "caja" }
        ]));
    app.get(format!("/api/cuentas/{id}"))
        .await
        .assert_ok()
        .assert_json_path("nombre", "Caja Ejemplo");

    app.put(format!("/api/cuentas/{id}"))
        .json(json!({ "codigo": "CAJA-01", "nombre": "Caja Ejemplo Editada", "tipo": "inversion" }))
        .await
        .assert_ok()
        .assert_json(json!({ "codigo": "CAJA-01", "nombre": "Caja Ejemplo Editada", "tipo": "inversion" }));
    app.put(format!("/api/cuentas/{id}"))
        .json(json!({ "codigo": "BANCO-02", "nombre": "Caja Ejemplo Editada", "tipo": "caja" }))
        .await
        .assert_invalid(&["codigo"]);

    app.delete(format!("/api/cuentas/{segundo_id}")).await.assert_no_content();
    app.get(format!("/api/cuentas/{segundo_id}")).await.assert_not_found();
    app.delete(format!("/api/cuentas/{id}")).await.assert_no_content();
    app.get("/api/cuentas").await.assert_ok().assert_exact_json(json!([]));

    Ok(())
}
