-- Categorías compartidas por todos los usuarios y todos los mapas.
-- La app trae las 9 de base aunque esta tabla no exista; acá se guardan también
-- las que crean los usuarios. "color" es el color de trazo (hex); la app calcula
-- el relleno y el fondo claro a partir de él.
CREATE TABLE IF NOT EXISTS categories (
  name        TEXT PRIMARY KEY CHECK (length(btrim(name)) BETWEEN 1 AND 60),
  color       TEXT NOT NULL CHECK (color ~ '^#[0-9A-Fa-f]{6}$'),
  created_by  UUID DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Sin repetidas aunque cambien mayúsculas o espacios
CREATE UNIQUE INDEX IF NOT EXISTS categories_name_lower_idx ON categories (lower(btrim(name)));

ALTER TABLE categories ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Authenticated read categories" ON categories;
CREATE POLICY "Authenticated read categories" ON categories
  FOR SELECT TO authenticated USING (true);

DROP POLICY IF EXISTS "Authenticated insert categories" ON categories;
CREATE POLICY "Authenticated insert categories" ON categories
  FOR INSERT TO authenticated WITH CHECK (created_by = auth.uid());

-- Sin políticas de UPDATE ni DELETE: desde la app no se pueden cambiar ni borrar.

-- Las 9 de base, con el mismo color de trazo que usa la app
INSERT INTO categories (name, color, created_by, created_at) VALUES
  ('Relación política',               '#C62828', NULL, '2026-01-01 00:00:01+00'),
  ('Relación Institucional',          '#1565C0', NULL, '2026-01-01 00:00:02+00'),
  ('Charlas/Actividades',             '#E65100', NULL, '2026-01-01 00:00:03+00'),
  ('Centros Juveniles',               '#2E7D32', NULL, '2026-01-01 00:00:04+00'),
  ('Aluvión/Periferia',               '#6A1B9A', NULL, '2026-01-01 00:00:05+00'),
  ('Informe',                         '#00838F', NULL, '2026-01-01 00:00:06+00'),
  ('Visitada con actividades',        '#F57F17', NULL, '2026-01-01 00:00:07+00'),
  ('Visitada con reuniones',          '#0D47A1', NULL, '2026-01-01 00:00:08+00'),
  ('Relación político/institucional', '#BF360C', NULL, '2026-01-01 00:00:09+00')
ON CONFLICT DO NOTHING;

NOTIFY pgrst, 'reload schema';
