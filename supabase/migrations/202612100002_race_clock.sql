create extension if not exists pg_cron;
select cron.schedule('bebeshnye-race-clock', '1 second', 'select race_private.tick()');
