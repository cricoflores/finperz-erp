use laravel::foundation::ApplicationBuilder;
use laravel::{Application, db};

use crate::routes;

db::migrations!(fn migrations = "database/migrations");

pub fn configure() -> ApplicationBuilder {
    Application::configure()
        .with_migrations(migrations())
        .with_schema(db::schema!("database/schema"))
        .with_routing(|routing, _| {
            routing.api(routes::api::routes).health("/up");
        })
}

pub fn create() -> Application {
    configure().create()
}
