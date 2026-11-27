-- Departamento / partido / comuna y localidad oficiales (Georef, datos.gob.ar - IGN / INDEC)
-- para cada entrada de visita. Columnas opcionales: las entradas existentes quedan en NULL.
ALTER TABLE visit_entries ADD COLUMN IF NOT EXISTS departamento_id TEXT;
ALTER TABLE visit_entries ADD COLUMN IF NOT EXISTS departamento    TEXT;
ALTER TABLE visit_entries ADD COLUMN IF NOT EXISTS localidad_id    TEXT;
ALTER TABLE visit_entries ADD COLUMN IF NOT EXISTS localidad       TEXT;

-- Avisar a PostgREST que recargue el esquema para que la app vea las columnas nuevas
NOTIFY pgrst, 'reload schema';
