-- For an empty, isolated, disposable benchmark database named fsqa.
DO $$
BEGIN
  IF current_database() <> 'fsqa' OR EXISTS (SELECT FROM public.aircraft) THEN
    RAISE EXCEPTION 'Requires empty fsqa';
  END IF;
END $$;
insert into aircraft (title, price, manufacturer, model, year, category, condition, state, city, ttaf, eng_hours,eng_tbo,status,created_at,description)
select case when i%2=0 then 'Cessna 182' else 'Cirrus SR22' end,150000+(i%500)*1000,case when i%2=0 then 'Cessna' else 'Cirrus' end,case when i%2=0 then '182' else 'SR22' end,1990+(i%35),'Single Engine Piston','Pre-Owned',case when i%3=0 then 'QLD' else 'NSW' end,'Sample',i%4000,i%2000,2000,'active',now()-i*interval '1 hour',repeat('Synthetic data. ',50) from generate_series(1,10000) i;
analyze aircraft;
