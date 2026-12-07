BEGIN;
CREATE ROLE parkin_payment_worker NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
GRANT USAGE ON SCHEMA public TO parkin_payment_worker;
GRANT EXECUTE ON FUNCTION public.attach_payment_order(uuid,text,integer),public.record_payment_capture(text,text,text,integer,text) TO parkin_payment_worker;
REVOKE ALL ON public.payment_intents,public.payment_events FROM parkin_payment_worker;
COMMIT;
