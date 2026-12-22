/**
 * The most used passwords of two published lists (the NCSC list of 2019 and the "10k most common" list, both from the
 * SecLists project, github.com/danielmiessler/SecLists, MIT licence, Copyright (c) 2018 Daniel Miessler), without the ones
 * the shapes of `commonPasswords.ts` already refuse and without rude words. Letters only stand in `LISTED_WORDS`: such a word
 * is common with digits and signs around it too. The rest stand in `LISTED_PASSWORDS` as typed.
 */
export const words = (text: string): string[] => text.trim().split(/\s+/);

export const LISTED_WORDS = words(`
  aaaaaa aardvark abcdef abcdefg aberdeen abnormal absolutely achilles action adgjmptw adidas adrian airborne airforce airplane
  albatros albert alejandra alejandro aleksandr alessandro alexande alexander alexandr alexandra alexandre alexis alliance allison
  amanda america american amoremio amsterda amsterdam anaconda anastasia anderson andrea andyod angel angela angelica angelina
  angels anhyeuem animal animated anthony antonio anything apollo apple apples aquarius argentina arthur asdfgh atlantic atlantis
  attitude august austin australi australia awesome azerty baby babyboy babydoll babygirl babygurl babylon backdoor badboy bailey
  balloons banana bandit barbie barcelon barefoot barney basketba bcfields beatrice beautiful beauty beavis beefcake benjamin
  bestfriend bigboy bigdaddy bigmoney billy billybob billyboy birdie birthday bismillah black blackbir blackcat blackdog blackhaw
  blackjac blackman blazer blessed blessing blink blizzard bluebird blueeyes bluemoon bobafett bond bonehead bonnie boomer boston
  bradford bradley brandon brandy braves brian brianna brighton brittany broadway bronco broncos brooklyn brothers brucelee bubba
  bubbles buckeyes buckshot buddy budlight budweise buffalo bulldog bulldogs bullseye business businessbabe buster butter buttercup
  butterfl butterfly cadillac caliente californ california caligula callaway calvin camaro cambiami cameron campbell canada canadian
  candyman captain cardinal career carlos carolina caroline carpediem carter cartman casanova casper catalina catherin catherine
  cavalier cdtnkfyf celebrity cent chainsaw champion chandler chargers charles charlott charlotte charlton charmed cheerleaers
  cheese chemical cherokee chester chevelle chevrole chevy cheyenne chicago chicken chickens children chocolat chopper chris
  chrisbln christia christian christie christin christina christine christmas christop christophe christopher cinnamon cjkysirj
  cjmasterinf clarence cleopatra clevelan clifford cocacola coffee colombia colorado coltrane columbia columbus comeer comeon
  commando compaq concrete consumer contortionist cookies cooldude cooper copper corvette cosworth courtney cowboy cowboys crawford
  crazybab creative cricket cristian cristina crusader crystal cupcake cutiepie daddy dakota dallas daniela danielle dannyboy
  darkness darkside darkstar david davidson dbrnjhbz debbie december defender deftones dennis designer destiny devildog dexter
  diablo diamonds dietcoke digital dilligaf dingdong dinosaur diosesfiel director discover diwtgm doctor dodgeram doggie doghouse
  dolphin dolphins donald donkey doughboy downtown dpbk dragonball dreams driver drowssap drpepper drummer eagle eagles earthlink
  edward einstein electric element elephant elizabet elizabeth eminem emmanuel engineer enter enterpri enterprise estrella eternity
  excalibu exigent experience experienced explorer falcon family fantasies february federico fender fernando fingerig fireball
  fishing fktrcfylh flamingo fletcher florence florida flounder flowers flyers fordf formula francesca francesco francisco francois
  frank frankie franklin freckles freddy frederic freeuser friend friends friendship friendster front frontier fyfcnfcbz gabriel
  gabriela gandalf gangsta gangster garfield gargoyle gateway gators gemini genius george georgia geronimo gesperrt getmoney
  getsdown gfhjkm ghbdtn giants ginger giovanni girls giuseppe godfathe godisgood godsmack godzilla goldberg golden goldfish
  goldstar goldwing golfball golfcourse golfer goodluck goodtime gordon grandma grateful greatone green greenbay greenday gregory
  gretchen groupd guardian guinness guitar gunner gwerty hahaha halflife hallo hamilton hammer handsome hannah hannibal happiness
  happy happyday hardrock harley harrison harrypotter hastings heather heaven hellfire hellokitty hellyeah helpme hercules hfjdk
  highland hockey hollister hollywoo hollywood homemade homepage hongkong hotdog hotmail hotstuff house houston hurrican hyperion
  icecream iceman idontknow ihateyou ilovegod ilovehim iloveme iloveu immortal imperial india infantry infinity intrepid intruder
  inuyasha isabella isabelle iverson iwantu jackie jackson jaguar james jamesbon jamesbond japanees japanese jasmine jason jasper
  jeanette jeremiah jeremy jessie johannes johncena johnny jonathan joseph joshua junior justdoit justin justinbieb juventus
  kamikaze kangaroo katerina katherine kathleen kawasaki kelly kentucky kenworth kevin keyboard keystone kimberly kingfish kingkong
  kingston kitten kitty kittycat knight kristina kristine labrador lacrosse ladybug lakers lalala lancelot lasvegas lauren lawrence
  lebron legend leonardo lifehack lifetime lightnin limewire linkedin linkinpark little liverpoo lizottes logitech lollipop london
  lonestar lonewolf longhorn lorraine louise loulou loveme lover loverboy lowrider lucky luckydog macdaddy maddog madeline madison
  maggie magic magicman magnolia magnum mahalkita majestic makaveli mamapapa manchest manchester maradona marathon marcius margaret
  margarita marianne marina marine mariners mariposa marlboro marseille marshall martin martinez marvin maryjane maryland matthew
  maverick maxwell meatball meathead meatloaf mechanic medicine megadeth megaparol melissa member meredith meridian merlin metallic
  metallica mexico michaela michelle michigan mickey microsof microsoft midnight military miller minecraft misfit mistress mitchell
  mohammed mommy money moneyman mongoose monica monique monopoly monster montreal moonlight morgan morpheus morrison mortgage
  motdepasse mother motorola mountain munchkin murphy mushroom music musicman mustang mustangs mylove myspace napoleon naruto nascar
  natalie natasha nathalie nathan national nebraska nelson netscape newcastl newyork nicholas nicolas nicole nikita nintendo nirvana
  nissan nonmember northern november number oklahoma oliver olivia omsairam onelove online orange original orlando overlord packers
  paintbal paintball pakistan panasoni panasonic panther panthers paradise parker parola passer passport passwor passwort patches
  patricia patrick patriots pavilion peaches peanut pearljam peekaboo penelope penguins pepper personal pertinant peter peterpan
  peterson phantom pharmacy phillies phillips phoenix pianoman pictuers piercing pineappl pineapple pinkfloy pitchers platinum
  player playtime please pleasure plymouth police poohbear pookie pool popcorn porkchop porsche portland portugal positive pounding
  power precious predator presario pretty prince princesa property pumpkin punisher punkrock purple qazxsw qqqqqq qqww qwaszx qweasd
  qwert qwertyu rabbit rachel racing ragnarok raiders railroad rainbow raistlin rammstein ranger rangers rasputin raymond rebecca
  redalert redneck redskins redsox redwings remember renegade research rhbcnbyf richard richards richmond rightnow roadking roadrunn
  robert robinson robotech rocket rockford rockhard rockstar rocky rolltide rootbeer rosebud rosemary rsavoy runescape runner rush
  sabrina sailboat sakura salvador samantha sammy samson samuel sandiego sandra santiago sapphire saratoga saturday saturn savannah
  scandinavian scarface scarlett school scooby scoobydo scoobydoo scooter scorpio scorpion scotland scott seahawks sebastia
  sebastian security seductive seminole semperfi sentinel septembe september serenity sergey shamrock shannon sharon shelby sherlock
  sherwood shopping showtime sierra silver simpsons sinclair sithlord skippy skittles skywalke slapshot slayer slipknot slippery
  smoke smokey sneakers snickers sniffing snoopdog snoopy snowball snowboar snuggles socrates softball software solution somethin
  something sophie southern southside sparky spartans spectrum speedy spencer spider spiderma spitfire spongebob springer squerting
  squirrel srinivas stallion standard starbuck stardust starfire starfish stargate starship startfinding startrek status steelers
  stella stephani stephanie stephen sterling steve steven stingray stonecol stonecold stranger strawberry streaming strength success
  sullivan sundance sunflower sunnyday super superfly supersta superstar sureno surfer svetlana sweet sweetheart sweetie sweetpea
  sweety swimming swinging swordfis swordfish sydney syracuse tacobell target tarheels taylor tazmania technics techniques teddybear
  telechargement temptress tennis tequiero teresa terminator terrapin tester testerer testing thailand thanatos thankyou thegreat
  theman theodore therock thirteen thompson threesom thuglife thumbnils thunder thursday tianya tiberius tiffany tiger tigers tigger
  timothy tinkerbell tinkle titleist tomcat tommyboy tomorrow topgun tottenha touching toyota trailers traveler travis treasure
  trfnthbyf triangle trinidad trinity trombone trouble truelove tucker tudelft tunafish turkey turtle tweety twilight uiopy ultimate
  unbelievable uncencored underdog undertaker underwear united universe vacation valentin valentina valentine valhalla vampire
  vampires vanessa vanhalen verbatim veronica veronika victor victoria viking vincent viper vkontakte vladimir volleyball voodoo
  voyager vqsablpzla vrbgqns walker walter warcraft warrior warriors waterloo webmaste webmaster werewolf westside westwood white
  whitesox whocares wildcats wildfire william williams willie willow wilson winner winston wizard wolfgang wolfpack wolverin
  wolverine wrangler wrestlin wrinkle xavier xbox yagjecc yamaha yankee yankees yellow yfdbufnjh yosemite yourmom yuantuo zachary
  zeppelin zerocool zxcvbn zxcvbnm zzzzzz`);

export const LISTED_PASSWORDS = new Set(words(`
  11235813 1123581321 12369874 123698745 135792468 14789632 147896325 18436572 1g2w3e4r 1v7upjw3nt 1x2zkg8w 31415926 3d8cubaj2e
  3odi15ngxb 3rjs1la7qe 4815162342 8j4ye3uz 9-11-1961 a838hfid fqrg7cs493 g9l2d1fzpy ig4abox4 iw14fi9j j38ifubn love4ever n0=acc3ss
  n8zgt5p0shw= ncc1701a ncc1701d ncc1701e nwo4life p3rat54797 pe#5gz29ptzmse qti7zxh18u sojdlg123aljg sz9kqcctwy tnk0mk16vx
  uqa9ebw445 w5txn36alfw x4ivyga51f zag12wsx`));
