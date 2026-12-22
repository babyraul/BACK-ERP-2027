-- P0: Aislamiento multi-tenant en índices únicos de clientes y proveedores + ampliación de emails en empresas y sucursales

ALTER TABLE "clientes" DROP CONSTRAINT IF EXISTS "clientes_tipo_documento_id_numero_documento_key";
DROP INDEX IF EXISTS "idx_clientes_tipo_dni_num";
CREATE UNIQUE INDEX IF NOT EXISTS "uq_clientes_empresa_tipo_dni_num"
  ON "clientes" USING btree ("empresa_id", "tipo_documento_id", "numero_documento");

ALTER TABLE "proveedores" DROP CONSTRAINT IF EXISTS "proveedores_ruc_key";
CREATE UNIQUE INDEX IF NOT EXISTS "uq_proveedores_empresa_ruc"
  ON "proveedores" USING btree ("empresa_id", "ruc");

ALTER TABLE "empresas"
  ALTER COLUMN "email1" TYPE varchar(150),
  ALTER COLUMN "email2" TYPE varchar(150);

ALTER TABLE "sucursales"
  ALTER COLUMN "email1" TYPE varchar(150),
  ALTER COLUMN "email2" TYPE varchar(150);
