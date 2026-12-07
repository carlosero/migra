// The classifier's own dictionary, in Spanish (with the words of each country:
// carro, coche, auto; pasaje, boleto, billete) and in English. Every entry is
// written as plainText gives it (lowercase, without accents, «ñ» as «n») and in
// singular, also inside phrases: a title still finds it in plural and in
// capitals («Pasajes», «VACUNAS», «cuentas de luz»). An entry of several words
// is a phrase: it counts as one single thing and its words are not counted
// again («cuenta de luz» is Casa though «cuenta» alone is Dinero). Small words
// inside a phrase are there to read it: «cuenta de luz» also finds «cuenta de
// la luz». Words that belong to several topics («cita», «mudanza», «carro»,
// «celular», «tele») stay out, or go only inside the phrases that settle them.
// Entries are separated by commas; line breaks only group them.

import type { TopicId } from './index'

/** The topics a thing decides, from the one that wins to the one that loses. */
export const THING_TOPICS = [
  'pets',
  'health',
  'travel',
  'shipping',
  'legal',
  'money',
  'home',
  'shopping',
] as const satisfies readonly TopicId[]

export type ThingTopic = (typeof THING_TOPICS)[number]

/** The topics a generic verb decides when there is no thing, in the same order. */
export const VERB_TOPICS = ['shipping', 'home', 'shopping'] as const satisfies readonly ThingTopic[]

export type VerbTopic = (typeof VERB_TOPICS)[number]

/**
 * Getting rid of something: one of these makes it Ventas, whatever else the
 * title says («Regalar la jaula vieja de los perros»).
 */
export const SELLING = `
  vender, vende, vendo, vendemos, vendido, venta, regalar, donar, donacion, donativo,
  rematar, remate, liquidar, subastar, subasta, tirar, botar, desechar, reciclar, reciclaje,
  deshacerse, deshacernos, deshacerme, desprenderse, mercado de pulga,
  sell, selling, sold, sale, donate, donation, giveaway, auction, dispose, declutter,
  recycle, recycling, marketplace, give away, get rid of, throw away, throw out, flea market
`

/** The things of each topic. */
export const THINGS: Readonly<Record<ThingTopic, string>> = {
  pets: `
    mascota, perro, perra, perrito, perrita, cachorro, cachorra, gato, gata, gatito, gatita,
    canino, canina, felino, felina, veterinario, veterinaria, microchip, jaula,
    transportadora, guacal, kennel, perrera, bozal, arenero, rascador, pulga, garrapata,
    antipulgas, desparasitar, desparasitacion, desparasitante, rabia, paseador, adiestrador,
    pajaro, loro, conejo, hamster, tortuga, pez, pecera,
    pet, dog, puppy, cat, kitten, vet, veterinarian, veterinary, leash, muzzle, rabies,
    flea, deworming, groomer, grooming, rabbit, parrot, turtle, litter box
  `,
  health: `
    salud, medico, medica, medicina, medicamento, doctor, doctora, clinica, hospital,
    consultorio, enfermera, enfermero, enfermedad, chequeo, tratamiento, receta, farmacia,
    pastilla, vitamina, vacuna, vacunar, vacunacion, sangre, laboratorio, radiografia,
    cirugia, cirujano, alergia, alergologo, botiquin, prepaga,
    dentista, dental, odontologo, odontologa, ortodoncista, oftalmologo, oftalmologa,
    optometrista, oculista, optica, anteojo, lente, gafa,
    terapia, terapeuta, psicologo, psicologa, psiquiatra, fisioterapia, fisioterapeuta,
    dermatologo, dermatologa, cardiologo, cardiologa, nutricionista,
    pediatra, pediatria, ginecologo, ginecologa, ginecologia, obstetra, obstetricia,
    embarazo, embarazada, prenatal, posparto, postparto, parto, partera, matrona, doula,
    ecografia, ultrasonido, lactancia, maternidad,
    seguro medico, historial medico, obra social, acido folico, donar sangre,
    health, healthcare, medical, medicine, medication, prescription, pharmacy, drugstore,
    physician, clinic, nurse, checkup, vaccine, vaccination, vaccinate, immunization,
    blood, vitamin, pill, surgery, surgeon, allergy, allergist,
    dentist, orthodontist, optometrist, ophthalmologist, optician, eyeglasses,
    therapy, therapist, psychologist, psychiatrist, physiotherapist, dermatologist,
    cardiologist, nutritionist, pediatrician, paediatrician, gynecologist, gynaecologist,
    obstetrician, ob, obgyn, midwife, pregnancy, pregnant, postpartum, ultrasound, birth,
    ob gyn, first aid, check up, flu shot, contact lens, eye exam
  `,
  travel: `
    viaje, viajar, pasaje, boleto, billete, tiquete, ticket, vuelo, volar, aerolinea, avion,
    aeropuerto, escala, pasajero, equipaje, maleta, valija, hotel, hostal, hospedaje,
    alojamiento, airbnb, traslado, ferry, crucero, itinerario,
    tarjeta de embarque, pase de abordar, alquiler de carro, alquiler de auto,
    alquiler de coche, alquilar carro, alquilar auto, alquilar coche, renta de carro,
    renta de auto, rentar carro, rentar auto,
    travel, flight, fly, airline, airplane, airport, layover, passenger, luggage, suitcase,
    baggage, motel, hostel, lodging, accommodation, shuttle, cruise, itinerary, boarding,
    carry on, check in, car rental, rental car, rent a car
  `,
  // Packing is a thing of Envíos, not a generic verb: «Empacar la ropa» is
  // packing, not shopping.
  shipping: `
    envio, encomienda, paquete, paqueteria, courier, caja, carton, cinta, embalaje, empaque,
    empacar, embalar, envolver, burbuja, contenedor, flete, fletero, mudancero, naviera,
    maritimo, guardamuebles, bodega, trastero, almacenaje, almacenamiento, pallet, palet,
    inventario, aduana,
    empresa de mudanza, compania de mudanza, camion de mudanza, mudanza internacional,
    presupuesto de mudanza, cotizar mudanza, contratar mudanza, seguro de mudanza,
    servicio de mudanza, traslado de mueble,
    shipping, shipment, box, cardboard, tape, bubble, wrap, pack, packing, crate, container,
    freight, storage, parcel, package, customs, inventory, movers,
    moving company, moving truck, moving quote
  `,
  legal: `
    visa, visado, residencia, residente, pasaporte, apostilla, apostillar, apostillado,
    acta, certificado, constancia, antecedente, penal, notaria, notario, notarial,
    notarizar, escribano, escribania, abogado, abogada, bufete, legal, juridico, juridica,
    gestor, gestoria, licencia, brevete, consulado, consular, embajada, migracion,
    migratorio, migratoria, inmigracion, emigracion, extranjeria, tramite, tramitar,
    documento, documentacion, papel, cedula, dni, identificacion, carnet, titulo, diploma,
    homologar, homologacion, convalidar, convalidacion, legalizar, legalizacion,
    traduccion, traducir, traductor, traductora, ciudadania, nacionalidad, naturalizacion,
    matrimonio, divorcio, custodia, testamento, herencia, juicio, juzgado, tribunal, multa,
    ley, permiso, registro, registrar, empadronamiento, empadronarse, padron, ayuntamiento,
    municipalidad, alcaldia, huella, biometria, biometrico, formulario, matricula, placa,
    poder general, carta poder, seguro social, contrato de trabajo, partida de nacimiento,
    comprobante de domicilio, comprobante de direccion, declaracion jurada, pase de conducir,
    passport, apostille, notary, notarize, notarized, lawyer, attorney, consulate, embassy,
    immigration, residency, resident, citizenship, nationality, naturalization, permit,
    license, licence, certificate, document, documentation, paperwork, registration,
    translation, translator, fingerprint, biometric, id, title, deed, divorce, custody,
    court, criminal,
    birth certificate, birth record, social security, proof of address, background check
  `,
  money: `
    dinero, plata, efectivo, banco, bancario, bancaria, cuenta, tarjeta, credito,
    crediticio, debito, prestamo, deuda, hipoteca, transferencia, transferir, impuesto,
    tributario, tributaria, fiscal, hacienda, seguro, aseguradora, poliza, pension,
    jubilacion, ahorro, ahorrar, inversion, invertir, divisa, moneda, dolar, euro, cajero,
    cheque, chequera, remesa, presupuesto, gasto, sueldo, salario, nomina, finanza,
    financiero, financiera, contador, contadora, contable, reembolso, iban, swift,
    casa de cambio, tipo de cambio, caja de ahorro, fondo de retiro, fondo de emergencia,
    plan de retiro, plazo fijo, declaracion de renta, liquidar deuda, liquidar tarjeta,
    liquidar prestamo, liquidar credito, liquidar hipoteca, liquidar cuenta,
    money, cash, bank, banking, account, card, credit, debit, loan, mortgage, debt, tax,
    insurance, insurer, retirement, saving, currency, exchange, transfer, budget, invoice,
    payroll, salary, paycheck, finance, financial, accountant, investment, invest, atm,
    refund, dollar
  `,
  home: `
    casa, hogar, vivienda, departamento, apartamento, piso, depa, depto, apto, monoambiente,
    inmueble, inmobiliaria, propiedad, alquiler, alquilar, arriendo, arrendar, arrendamiento,
    arrendador, arrendadora, arrendatario, arrendataria, renta, rentar, inquilino, inquilina,
    casero, casera, dueno, duena, propietario, propietaria, contrato, fianza, garantia, aval,
    fiador, garante, deposito,
    luz, electricidad, agua, gas, internet, wifi, telefono, telefonia, chip, sim, esim,
    servicio, direccion, domicilio, llave, cerradura, cerrajero, limpieza, limpiar, plomero,
    fontanero, electricista, pared, edificio, portero, conserje, condominio, garaje, cochera,
    cuenta de luz, cuenta de agua, cuenta de gas, cuenta de internet, cuenta de telefono,
    cuenta de celular, cuenta de electricidad, contador de luz, contador de agua,
    contador de gas, cambio de direccion, cambio de domicilio, reenvio de correo,
    redireccion de correo, linea de celular, linea movil, linea telefonica, plan de celular,
    plan de dato, tarjeta sim, bien raiz, wi fi,
    house, home, housing, apartment, flat, condo, property, realtor, landlord, landlady,
    tenant, lease, rent, rental, deposit, utility, electricity, water, broadband, phone,
    key, lock, locksmith, cleaning, clean, address, plumber, electrician, garage,
    real estate, mail forwarding, forward mail, transfer utility, move out, move in, moving out,
    electric bill, power bill
  `,
  shopping: `
    mueble, mobiliario, sofa, sillon, silla, mesa, escritorio, cama, colchon, cuna, almohada,
    sabana, cobija, manta, frazada, edredon, toalla, cortina, lampara, estante, estanteria,
    librero, armario, closet, ropero, comoda,
    electrodomestico, nevera, refrigerador, refrigeradora, heladera, frigorifico, refri,
    lavadora, lavarropas, secadora, lavavajillas, lavaplatos, microondas, horno, estufa,
    licuadora, cafetera, tostadora, aspiradora, plancha, ventilador, calentador, televisor,
    pantalla, computadora, computador, ordenador, laptop, portatil, impresora, tableta,
    tablet, audifono, auricular, cargador, adaptador, enchufe, transformador, regleta, pila,
    bateria,
    ropa, abrigo, chaqueta, chamarra, campera, zapato, zapatilla, bota, pantalon, camisa,
    vestido, uniforme, pijama, calcetin, paraguas, impermeable,
    vajilla, plato, vaso, taza, olla, sarten, cubierto, utensilio, supermercado, mercado,
    despensa, abarrote, pan,
    panal, panalera, biberon, mamadera, tetero, cochecito, carriola, carreola, portabebes,
    sacaleches, juguete, bicicleta, bici, herramienta, tienda, regalo,
    aire acondicionado, papel higienico, papel de regalo, papel de cocina, papel aluminio,
    lente de sol, gafa de sol, anteojo de sol, coche de bebe, carrito de bebe,
    furniture, couch, chair, table, desk, bed, mattress, crib, pillow, blanket, bedding,
    towel, curtain, lamp, shelf, shelving, bookcase, wardrobe, dresser, appliance, fridge,
    refrigerator, freezer, washer, dryer, dishwasher, microwave, oven, stove, blender,
    toaster, vacuum, heater, computer, printer, headphone, charger, adapter, adaptor, plug,
    battery, clothes, clothing, coat, jacket, shoe, boot, sneaker, shirt, dress, uniform,
    pajama, sock, umbrella, raincoat, sunglasses, dish, plate, cup, mug, cutlery, utensil,
    grocery, supermarket, diaper, stroller, bottle, toy, bike, bicycle, tool, gift, shop,
    shopping,
    air conditioner, power strip, car seat, toilet paper, wrapping paper, paper towel
  `,
}

/**
 * Verbs that only decide when there is no thing at all: «Comprar cosas» is
 * Compras, «Enviar el carro» Envíos, «Cancelar el gimnasio» Casa; but
 * «Comprar los pasajes» goes by the pasajes.
 */
export const VERBS: Readonly<Record<VerbTopic, string>> = {
  shipping: `enviar, mandar, despachar, ship, send`,
  home: `
    cancelar, contratar, dar de baja, darse de baja, dar de alta, darse de alta,
    cancel, hire
  `,
  shopping: `comprar, compra, buy, purchase`,
}

/**
 * Phrases that look like a topic and are not one: they use up their words and
 * say nothing («Mandar un mensaje a la abuela» is not an Envío).
 */
export const NEUTRAL = `
  enviar mensaje, mandar mensaje, enviar correo, mandar correo, enviar email, mandar email,
  enviar mail, mandar mail, enviar whatsapp, mandar whatsapp,
  darse cuenta, cuenta regresiva,
  mandar arreglar, mandar hacer, mandar reparar, mandar lavar, mandar limpiar,
  send message, send email, send mail, send text
`

/**
 * Small words: never an entry, and skipped inside phrases. English particles
 * («in», «on», «out», «up», «away») are not small: «check in», «move out».
 */
export const SMALL_WORDS = `
  a, al, con, de, del, desde, e, el, en, entre, esa, esas, ese, esos, esta, estas, este,
  estos, hacia, hasta, la, las, le, les, lo, los, me, mi, mis, nos, nuestra, nuestras,
  nuestro, nuestros, o, para, por, que, se, sin, sobre, su, sus, te, tu, tus, u, un, una,
  unas, uno, unos, y,
  an, and, at, by, for, from, her, his, it, its, my, of, or, our, s, that, the, their,
  these, this, those, to, with, your
`
