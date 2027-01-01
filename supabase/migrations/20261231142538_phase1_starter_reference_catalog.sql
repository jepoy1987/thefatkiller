-- Owner-approved staging reference catalog, pending professional review before
-- production release. These 100 g reference units are not portion advice.
-- Source: USDA Standard Reference (SR27/2014, SR28/2015), edible portion.
-- https://www.ars.usda.gov/ARSUserFiles/80400525/Data/SR27/reports/sr27fg09.pdf#page=60 (09003)
-- https://www.ars.usda.gov/ARSUserFiles/80400525/Data/SR27/reports/sr27fg09.pdf#page=146 (09040)
-- https://www.ars.usda.gov/ARSUserFiles/80400535/Data/SR/SR28/reports/sr28fg20.pdf#page=325 (20045)
-- https://www.ars.usda.gov/ARSUserFiles/80400525/Data/SR/SR28/reports/sr28fg01.pdf#page=384 (01129)
-- https://www.ars.usda.gov/ARSUserFiles/80400535/Data/SR/SR28/reports/sr28fg11.pdf#page=448 (11124)
insert into public.foods (owner_user_id,source,external_id,name,serving_size,serving_unit,calories,protein_g,carbs_g,fat_g,fiber_g,sugar_g)
values
 (null,'system','usda-sr27:09003','Apple, raw with skin (USDA SR27)',100,'g',52,0.26,13.81,0.17,2.40,10.39),
 (null,'system','usda-sr27:09040','Banana, raw (USDA SR27)',100,'g',89,1.09,22.84,0.33,2.60,12.23),
 (null,'system','usda-sr28:20045','White long-grain enriched rice, cooked (USDA SR28)',100,'g',130,2.69,28.17,0.28,0.40,0.05),
 (null,'system','usda-sr28:01129','Whole hard-boiled egg (USDA SR28)',100,'g',155,12.58,1.12,10.61,0.00,1.12),
 (null,'system','usda-sr28:11124','Carrot, raw (USDA SR28)',100,'g',41,0.93,9.58,0.24,2.80,4.74)
on conflict (source,external_id) where external_id is not null do nothing;

-- Recording categories only; no workouts, targets or medical instructions
-- are assigned to members. Do not overwrite any existing global record.
insert into public.exercises (owner_user_id,name,category,equipment,tracking_type,instructions)
select null,v.name,v.category,v.equipment,v.tracking_type,v.instructions
from (values
 ('Seated mobility','mobility','none','duration','Record time spent on a seated mobility activity you choose.'),
 ('Standing mobility','mobility','none','duration','Record time spent on your usual standing mobility activity.'),
 ('Stretching','mobility','none','duration','Record your actual activity duration.'),
 ('Swimming','cardio','other','duration_distance','Record time and distance if already measured.'),
 ('Rowing machine','cardio','cardio_machine','duration_distance','Record the time and distance shown by the machine.'),
 ('Elliptical','cardio','cardio_machine','duration_distance','Record the time and distance shown by the machine.'),
 ('Treadmill walking','cardio','cardio_machine','duration_distance','Record actual time and distance.'),
 ('Resistance band row','strength','band','sets_reps','Record sets and repetitions you completed.'),
 ('Sit-to-stand','strength','bodyweight','bodyweight','Record repetitions you completed.'),
 ('Calf raise','strength','bodyweight','bodyweight','Record repetitions you completed.')
) as v(name,category,equipment,tracking_type,instructions)
where not exists(select 1 from public.exercises e where e.owner_user_id is null and lower(e.name)=lower(v.name));
