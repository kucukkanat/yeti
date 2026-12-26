/**
 * Passwords that are a small picture, such as "brave otter paints yellow kettles and tiny ladders". Easy to remember and
 * to say out loud, and still one of about 2^54: every word is drawn on
 * its own, and each guess costs a second of scrypt. The lists hold words that sound and look different.
 */
const words = (s: string) => s.trim().split(/\s+/);

export const LOOKS = words(`
able acid agile amber ample angry antique arctic autumn awake awkward bald basic bitter blank blazing blond blue blunt bold bouncy brave bright brisk broken bronze brown bubbly bumpy busy
calm careful casual charming cheap cheerful chilly chubby classic clean clever clumsy cold colourful comfy cosy crafty crazy creamy crimson crispy crooked crunchy curious curly cute daring dark dazzling deep
delicate dizzy double dreamy dry dusty eager early electric elegant empty endless enormous epic exotic faded fair faithful famous fancy fast fearless fierce fiery flat floating fluffy foggy folded foolish formal fragile
freezing fresh friendly frosty frozen funny fuzzy gentle giant gifted glad gleaming gloomy glossy golden graceful grand grateful greasy green grey grumpy handmade handsome handy happy heavy helpful hidden hollow
honest hot huge humble hungry icy ideal idle invisible itchy jazzy jolly juicy jumbo kind large lazy leafy light little lively lonely long loose loud lovely loyal lucky magic marble mellow
melted merry messy mighty mild minty misty modern muddy musical mysterious narrow neat nervous new nifty nimble noble noisy odd old orange oval pale patient peaceful peppery perfect pink playful plump polished
polite proud puffy purple puzzled quick quiet rapid rare ready red rich ripe royal rubber rusty salty sandy scruffy secret serious shaggy sharp shiny shy silent silky silly silver simple sleepy slippery
slow small smart smoky smooth sneaky snowy soft sour spicy spotted square steady sticky stormy striped strong sturdy sunny swift tall tangled tasty tender tidy tiny
`);
export const WHO = words(`
alligator alpaca ant antelope armadillo badger bat bear beaver bee beetle bison buffalo butterfly camel canary cat chameleon cheetah chicken chipmunk cobra cougar cow coyote crab cricket crocodile crow
deer dinosaur dog dolphin donkey dove dragon dragonfly duck eagle elephant falcon ferret flamingo fox frog gazelle gecko giraffe goat goldfish goose gorilla grasshopper hamster hawk hedgehog heron hippo horse hyena
iguana jaguar jellyfish kangaroo kitten koala ladybird lemur leopard lion lizard llama lobster lynx magpie mammoth meerkat mole monkey moose mosquito moth mouse octopus ostrich otter owl panda panther parrot peacock pelican
penguin pig pigeon pony porcupine puffin puppy rabbit raccoon rat raven reindeer rhino robin salmon scorpion seahorse seal shark sheep shrimp skunk sloth snail snake sparrow spider squid squirrel starfish stork swan tiger
toad tortoise turkey turtle unicorn walrus weasel whale wolf wombat yeti zebra
`);
export const DOES = words(`
adopts arranges balances blesses boils borrows breaks brings brushes builds buries buys carries carves catches chases chooses cleans climbs collects combs cooks copies counts covers crushes decorates delivers designs dislikes
draws dreams drops eats empties exchanges explains explores feeds finds fixes flips folds follows forgets freezes gathers glues grabs greets guards hammers hates hears hides hugs hunts imagines inspects invents irons
juggles keeps kicks kisses knits launches licks lifts loses loves mails measures melts mends misses mixes moves needs offers opens orders packs paints parks peels photographs pickles plants polishes pours praises protects
pulls pushes rents repairs rescues rides rings rolls saves scatters scrubs sells sews shakes shares shows sings sketches smells sniffs spills spins splashes squeezes stacks steals stirs studies swallows swaps sweeps tastes teaches
throws tickles touches trades trusts
`);
export const WHAT = words(`
accordions acorns airplanes almonds anchors anvils apples apricots armchairs arrows avocados bagels bagpipes balloons bananas bandages banjos barrels baskets bathtubs batteries beads beans bells belts benches berries bicycles biscuits blankets
blenders boats bonfires books boots bottles boulders bowls boxes bracelets bridges brooms buckets burgers buses buttons cabbages cabins cactuses cakes calendars cameras candles candy cannons canoes carpets carrots castles catapults
ceilings chains chairs cheeses cherries chimneys chocolates clocks clouds coats coconuts coffee coins comets compasses computers cookies corks couches crayons crowns cucumbers cupcakes cups curtains cushions daisies deserts desks diamonds
diaries dishes dolls donuts doorbells doors dreams dresses drums dumplings earrings eggs elevators engines envelopes erasers fences feathers figs flags flowers flutes forests forks fountains fridges gardens garlic gates gifts
glaciers glasses globes gloves grapes guitars hammocks hammers handbags harps hats helicopters helmets honey hoses hotels houses igloos islands jackets jars jeans jigsaws kayaks kettles keys kites kiwis knobs lamps
lanterns lemons letters lighthouses lightbulbs limes lollipops magnets maps marbles marshmallows masks matches mattresses medals melons microscopes mirrors mittens moons mountains muffins mugs mushrooms napkins necklaces needles newspapers noodles notebooks
novels nutmegs oceans olives omelettes onions oranges ovens paintings pancakes parachutes parcels peaches peanuts pears pebbles pencils pianos picnics pies pillows pineapples pizzas planets plates plums poems pockets popcorn postcards
potatoes pretzels pumpkins puppets puzzles pyramids radios rafts rainbows raisins ribbons robots rockets ropes roses rugs sails sandals sandwiches satellites saucepans sausages saxophones scarves scissors seesaws shells shoes shovels skates
skis sledges socks sofas spoons
`);

/** Rejection sampling keeps every word equally likely. */
export function pick(from: ArrayLike<string>): string {
  const limit = 65536 - (65536 % from.length);
  for (;;) {
    const n = crypto.getRandomValues(new Uint16Array(1))[0]!;
    if (n < limit) return from[n % from.length]!;
  }
}
export const suggestPhrase = () => `${pick(LOOKS)} ${pick(WHO)} ${pick(DOES)} ${pick(LOOKS)} ${pick(WHAT)} and ${pick(LOOKS)} ${pick(WHAT)}`;

/** The same phrase as it may be typed years later: with a capital, a full stop, or one space too many. */
export const tidyPhrase = (s: string) => s.trim().toLowerCase().replace(/[.\s]+$/, '').replace(/[\s-]+/g, ' ');
