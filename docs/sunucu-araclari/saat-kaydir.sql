-- Prisma'nın gerçek saatten yazdığı kayıt zamanlarını sahte saate taşır. Yalnız db-tarih.sh kurar.
CREATE FUNCTION zz_kaydir() RETURNS trigger LANGUAGE plpgsql AS $f$
DECLARE j jsonb := to_jsonb(NEW); g timestamp := (now() AT TIME ZONE 'UTC') - interval 'FARK seconds'; k text; v text; d jsonb := '{}'; a text := to_char(g,'YYYY-MM-DD"T"HH24'); b text := to_char(g - interval '10 minutes','YYYY-MM-DD"T"HH24'); c text := to_char(g + interval '10 minutes','YYYY-MM-DD"T"HH24');
BEGIN
  IF position(a in j::text)=0 AND position(b in j::text)=0 AND position(c in j::text)=0 THEN RETURN NEW; END IF;
  FOR k,v IN SELECT * FROM jsonb_each_text(j) LOOP
    IF length(v) BETWEEN 19 AND 32 AND (v LIKE a||'%' OR v LIKE b||'%' OR v LIKE c||'%') THEN d := d || jsonb_build_object(k, to_jsonb(v::timestamp + interval 'FARK seconds')); END IF;
  END LOOP;
  RETURN jsonb_populate_record(NEW, d);
END $f$;
CREATE FUNCTION zz_kur() RETURNS event_trigger LANGUAGE plpgsql AS $f$
DECLARE o record; BEGIN
  FOR o IN SELECT objid::regclass AS t FROM pg_event_trigger_ddl_commands() WHERE command_tag='CREATE TABLE' AND object_type='table' AND NOT in_extension LOOP
    IF EXISTS (SELECT 1 FROM pg_class WHERE oid=o.t AND relpersistence='p' AND relkind='r') THEN EXECUTE format('CREATE TRIGGER aaa_zz_kaydir BEFORE INSERT OR UPDATE ON %s FOR EACH ROW EXECUTE FUNCTION public.zz_kaydir()', o.t); END IF;
  END LOOP; END $f$;
GRANT EXECUTE ON FUNCTION zz_kaydir() TO PUBLIC;
CREATE EVENT TRIGGER zz_kur ON ddl_command_end WHEN TAG IN ('CREATE TABLE') EXECUTE FUNCTION zz_kur();
