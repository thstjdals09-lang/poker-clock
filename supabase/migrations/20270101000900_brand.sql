-- 서비스 이름을 OVERLAY HUNTER 로 바꾼다.
-- 처음 넣어 둔 이름(POKER CLOCK) 그대로일 때만 바꾸고, 관리자가 다른 이름으로 정해 둔 것은 건드리지 않는다.
update public.public_settings
   set value = '"OVERLAY HUNTER"'::jsonb
 where key = 'site_name'
   and value = '"POKER CLOCK"'::jsonb;
