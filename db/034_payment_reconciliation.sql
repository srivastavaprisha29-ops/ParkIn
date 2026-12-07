BEGIN;
CREATE TABLE public.payment_events(event_id text PRIMARY KEY,order_id text NOT NULL,payment_id text NOT NULL,amount_paise integer NOT NULL CHECK(amount_paise>0),received_at timestamptz NOT NULL DEFAULT clock_timestamp());
REVOKE ALL ON public.payment_events FROM PUBLIC,parkin_api;
CREATE FUNCTION public.attach_payment_order(p_intent uuid,p_order text,p_amount integer) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,public,pg_temp AS $$
DECLARE p public.payment_intents;
BEGIN
 SELECT * INTO p FROM public.payment_intents WHERE id=p_intent FOR UPDATE;
 IF NOT FOUND OR p_amount IS DISTINCT FROM p.amount_paise OR p_order IS NULL OR p_order !~ '^order_[A-Za-z0-9_]{1,100}$' THEN RAISE EXCEPTION 'Order mismatch' USING ERRCODE='22023'; END IF;
 IF p.provider_order_id=p_order THEN RETURN jsonb_build_object('id',p.id,'status',p.status); END IF;
 IF p.status<>'pending' THEN RAISE EXCEPTION 'Order already assigned' USING ERRCODE='22023'; END IF;
 UPDATE public.payment_intents SET provider_order_id=p_order,status='ordered' WHERE id=p.id;
 RETURN jsonb_build_object('id',p.id,'status','ordered');
END $$;
CREATE FUNCTION public.record_payment_capture(p_event text,p_order text,p_payment text,p_amount integer,p_currency text) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,public,pg_temp AS $$
DECLARE p public.payment_intents; e public.payment_events;
BEGIN
 IF p_event IS NULL OR length(p_event) NOT BETWEEN 1 AND 200 OR p_payment IS NULL OR p_payment !~ '^pay_[A-Za-z0-9_]{1,100}$' OR p_currency IS DISTINCT FROM 'INR' THEN RAISE EXCEPTION 'Invalid capture' USING ERRCODE='22023'; END IF;
 SELECT * INTO p FROM public.payment_intents WHERE provider_order_id=p_order FOR UPDATE;
 IF NOT FOUND OR p_amount IS DISTINCT FROM p.amount_paise THEN RAISE EXCEPTION 'Capture mismatch' USING ERRCODE='22023'; END IF;
 INSERT INTO public.payment_events(event_id,order_id,payment_id,amount_paise) VALUES(p_event,p_order,p_payment,p_amount) ON CONFLICT DO NOTHING;
 SELECT * INTO STRICT e FROM public.payment_events WHERE event_id=p_event;
 IF (e.order_id,e.payment_id,e.amount_paise) IS DISTINCT FROM (p_order,p_payment,p_amount) THEN RAISE EXCEPTION 'Event mismatch' USING ERRCODE='22023'; END IF;
 IF p.provider_payment_id=p_payment AND p.status IN ('captured','refund_pending','refunded') THEN RETURN jsonb_build_object('id',p.id,'status',p.status); END IF;
 IF p.status<>'ordered' THEN RAISE EXCEPTION 'Capture transition rejected' USING ERRCODE='22023'; END IF;
 UPDATE public.payment_intents SET provider_payment_id=p_payment,status='captured' WHERE id=p.id;
 RETURN jsonb_build_object('id',p.id,'status','captured');
END $$;
REVOKE ALL ON FUNCTION public.attach_payment_order(uuid,text,integer),public.record_payment_capture(text,text,text,integer,text) FROM PUBLIC,parkin_api;
-- Privileged reconciliation functions deliberately not exposed to the ordinary API role.
COMMIT;
