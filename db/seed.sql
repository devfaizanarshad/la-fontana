-- Seed data transcribed from the printed menu (same as the previous app.js).
insert into menu_items (id, name, price_pence, ingredients, note, sort_order) values
 ('margherita','Margherita (V)',1000,'{"Tomato sauce","Mozzarella"}',null,1),
 ('salamino','Salamino',1300,'{"Pepperoni","Mozzarella","Tomato sauce"}',null,2),
 ('prosciutto-funghi','Prosciutto e Funghi',1380,'{"Ham","Mushrooms","Mozzarella","Tomato sauce"}',null,3),
 ('calabrese','La Calabrese',1370,'{"Nduja spicy sausage","Tomato sauce","Mozzarella"}',null,4),
 ('golosa','La Golosa (V)',1400,'{"Gorgonzola cheese","Onion","Mozzarella","Tomato sauce"}',null,5),
 ('vegetariana','Vegetariana (V)',1370,'{"Roasted bell pepper","Grilled courgette","Mushroom","Red onion","Mozzarella","Tomato sauce"}',null,6),
 ('bufalina','Bufalina (V)',1450,'{"Tomato sauce","Buffalo mozzarella","Parmigiano","Fresh basil"}',null,7),
 ('quattro-formaggi','Quattro Formaggi (V)',1450,'{"Gorgonzola","Goat cheese","Parmigiano","Mozzarella","Tomato sauce"}',null,8),
 ('fontana','La Fontana',1550,'{"Tomato sauce","Mozzarella","Parma ham","Parmesan","Fresh rocket"}',null,9),
 ('calzone','Calzone',1650,'{"Spinach","Ham","Mushrooms","Mozzarella","Tomato sauce"}','Folded pizza filled with',10),
 ('napoletana','Napoletana',1500,'{"Anchovies","Olives","Capers","Tomato sauce","Mozzarella"}',null,11),
 ('ghiotta','La Ghiotta',1700,'{"Chilli beef","Garlic sausage","Pepperoni","Ham","Onion","Mozzarella","Tomato sauce"}',null,12),
 ('bianca','Bianca',1550,'{"Ham","Mushroom","Spinach","Garlic","Mozzarella","White sauce","Parmesan shavings"}',null,13),
 ('bruschetta','Bruschetta',850,'{"Garlic bread","Fresh tomatoes","Basil"}',null,14),
 ('capricciosa','Capricciosa',1550,'{"Ham","Mushrooms","Artichoke","Olives","Tomato sauce","Mozzarella"}',null,15)
on conflict (id) do nothing;

insert into toppings (name, price_pence, sort_order) values
 ('Extra Cheese',100,1),('Black Olives',100,2),('Fresh Chilli',100,3),('Marinated Paneer Tikka',100,4),
 ('Pineapple',100,5),('Spring Onion',100,6),('Bacon',100,7),('Pepperoni',100,8),('Spicy Pork',100,9),
 ('Chinese Chicken',100,10),('Plain Chicken',100,11),('Anchovies',100,12)
on conflict (name) do nothing;
