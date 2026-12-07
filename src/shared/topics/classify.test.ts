import { describe, expect, it } from 'vitest'
import { plainText } from '../text'
import { classify, dictionaryEntries, entryKey, singularForms } from './classify'
import {
  NEUTRAL,
  SELLING,
  SMALL_WORDS,
  THING_TOPICS,
  THINGS,
  VERB_TOPICS,
  VERBS,
} from './dictionary'
import type { TopicId } from './index'

type Case = [title: string, topic: TopicId]

/** The table of the spec, exactly. */
const SPEC: Case[] = [
  ['Vender el carro', 'selling'],
  ['Regalar la jaula vieja de los perros', 'selling'],
  ['Certificado de salud de los perros', 'pets'],
  ['Comprar transportadoras para los perros', 'pets'],
  ['Seguro médico internacional', 'health'],
  ['Comprar los pasajes', 'travel'],
  ['Cotizar un contenedor', 'shipping'],
  ['Apostillar los títulos', 'legal'],
  ['Abrir una cuenta en un banco de allá', 'money'],
  ['Cancelar el internet', 'home'],
  ['Comprar un colchón', 'shopping'],
]

/** Titles as people write them, by the topic where they belong. */
const BY_TOPIC: Record<TopicId, string[]> = {
  legal: [
    'Renovar los pasaportes',
    'Sacar la visa de residente',
    'Visa de trabajo',
    'Apostillar las actas de nacimiento',
    'Antecedentes penales apostillados',
    'Cita en el consulado',
    'Traducción oficial de los títulos',
    'Licencia de conducir internacional',
    'Legalizar el diploma',
    'Homologar el título universitario',
    'Certificado de matrimonio',
    'Partida de nacimiento',
    'Huellas en migración',
    'Formulario de la visa',
    'Buscar abogada de inmigración',
    'Notarizar la carta poder',
    'Copias de la cédula',
    'Sacar el DNI',
    'Trámites en el ayuntamiento',
    'Empadronarse allá',
    'Placas del carro',
    'Juntar los papeles',
    'Carta poder para la mudanza',
    'Renew passports',
    'Apostille the diplomas',
    'Visa interview at the embassy',
    'Get the documents notarized',
    'Birth certificate copies',
    'Background check',
    'Power of attorney',
    "International driver's license",
    'Immigration lawyer',
    'Proof of address for the visa',
  ],
  money: [
    'Cerrar las cuentas de acá',
    'Avisar al banco del cambio de dirección',
    'Transferir los ahorros',
    'Cambiar dólares a euros',
    'Pedir la tarjeta de crédito internacional',
    'Cancelar las tarjetas',
    'Declaración de impuestos',
    'Seguro del carro',
    'Seguro de vida',
    'Pagar la hipoteca',
    'Pagar la deuda de la tarjeta',
    'Presupuesto del primer mes',
    'Buscar una casa de cambio',
    'Sacar efectivo del cajero',
    'Cobrar el último sueldo',
    'Mover el fondo de retiro',
    'Contador para los impuestos de allá',
    'Open a bank account',
    'Close the credit cards',
    'File taxes',
    'Transfer savings',
    'Exchange currency',
    'Car insurance',
    'Pay off the loan',
    'Budget for the first month',
    'Cancel the credit card',
  ],
  health: [
    'Cita con el pediatra',
    'Buscar ginecóloga allá',
    'Control prenatal',
    'Ecografía del tercer trimestre',
    'Recetas de las medicinas',
    'Historial médico',
    'Pedir el historial médico al doctor',
    'Lentes de contacto de repuesto',
    'Examen de la vista con el oftalmólogo',
    'Vitaminas prenatales',
    'Terapia con la psicóloga',
    'Botiquín de primeros auxilios',
    'Seguro de salud',
    'Farmacia cerca de la casa nueva',
    'Obra social allá',
    'Ácido fólico',
    'Vacuna de la gripe',
    'Plan de parto',
    'Clases de lactancia',
    'Find a pediatrician',
    'Prenatal checkup',
    'OB-GYN appointment',
    'OB appointment',
    'Refill prescriptions',
    'Medical records from the clinic',
    'Pregnancy vitamins',
    'Dentist before leaving',
    'Health insurance abroad',
    'New eyeglasses',
    'Find a midwife',
    'Flu shots',
    'First aid kit',
  ],
  pets: [
    'Vacuna de la rabia',
    'Microchip del gato',
    'Llevar al perro al veterinario',
    'Pasaporte para mascotas',
    'Permiso de importación de las mascotas',
    'Desparasitar a los gatos',
    'Jaula para el vuelo',
    'Comida para perros',
    'Paseador para los perros',
    'Arena para la gata',
    'Pipeta antipulgas',
    'Cachorros',
    'Vet appointment',
    'Rabies shots for the dogs',
    'Pet passport',
    'Dog crate for the flight',
    'Microchip the cat',
    'Buy dog food',
    'Kennel for the puppy',
    'Cat litter box',
  ],
  selling: [
    'Vender los muebles',
    'Venta de garaje',
    'Donar la ropa de invierno',
    'Rematar el sofá',
    'Liquidar todo lo de la cocina',
    'Deshacerse de los libros',
    'Tirar los papeles viejos',
    'Regalar las plantas',
    'Subastar la bici',
    'Se vende sofá cama',
    'Llevar la ropa al mercado de pulgas',
    'Sell the car',
    'Donate old clothes',
    'Give away the plants',
    'Get rid of the old mattress',
    'Garage sale',
    'Throw away old papers',
    'Selling the couch',
  ],
  shipping: [
    'Comprar cajas',
    'Cajas de cartón',
    'Cinta de embalaje',
    'Plástico de burbujas',
    'Contratar la empresa de mudanzas',
    'Mudanceros para el sábado',
    'Alquilar un guardamuebles',
    'Enviar las cajas por courier',
    'Empacar la cocina',
    'Empacar la ropa de invierno',
    'Inventario para la aduana',
    'Cotizar la mudanza',
    'Mandar las encomiendas',
    'Ship the boxes',
    'Buy packing tape',
    'Bubble wrap',
    'Book the movers',
    'Moving company quotes',
    'Storage unit for the furniture',
    'Pack the kitchen',
    'Customs inventory',
  ],
  travel: [
    'Pasajes de avión',
    'Reservar el hotel de la primera semana',
    'Boletos de ida',
    'Billetes de tren',
    'Maletas extra',
    'Exceso de equipaje',
    'Traslado al aeropuerto',
    'Hacer el check-in',
    'Tarjeta de embarque',
    'Alquilar un carro allá',
    'Airbnb para el primer mes',
    'Seguro de viaje',
    'Elegir los asientos del vuelo',
    'Book the flights',
    'Buy plane tickets',
    'Hotel near the airport',
    'Pack the suitcases',
    'Online check-in',
    'Rent a car',
    'Airport shuttle',
    'Carry-on luggage',
  ],
  home: [
    'Pagar el alquiler',
    'Recuperar el depósito',
    'Avisar al casero',
    'Buscar departamento allá',
    'Firmar el contrato de alquiler',
    'Cambio de dirección en el correo',
    'Dar de baja la luz',
    'Instalar internet en el depa',
    'Contratar el agua',
    'Limpieza del departamento',
    'Entregar las llaves',
    'Cerrajero para cambiar la cerradura',
    'Chip para el celular',
    'Plan de datos',
    'Agente de bienes raíces',
    'Pay the electric bill',
    'Get the security deposit back',
    'Find an apartment',
    'Sign the lease',
    'Set up mail forwarding',
    'Return the keys to the landlord',
    'Move-out cleaning',
    'Utilities for the new place',
  ],
  shopping: [
    'Comprar muebles allá',
    'Sofá nuevo',
    'Adaptadores de enchufe',
    'Lavadora y secadora',
    'Refrigeradora',
    'Nevera',
    'Heladera',
    'Microondas',
    'Ropa de invierno',
    'Zapatos para la lluvia',
    'Sábanas y toallas nuevas',
    'Lámpara para el escritorio',
    'Juguetes para los niños',
    'Computadora nueva',
    'Toallas y sábanas',
    'Regalos de despedida',
    'Aire acondicionado',
    'Buy a mattress',
    'New couch',
    'Plug adapters',
    'Winter clothes',
    'Baby stroller',
    'Crib and mattress',
    'Diapers',
    'Buy a fridge',
    'Sunglasses',
    'Kitchen utensils',
    'Groceries for the first week',
    'Car seat for the baby',
  ],
  other: [
    'Llamar a la abuela',
    'Despedida con los amigos',
    'Renunciar al trabajo',
    'Organizar la fiesta de despedida',
    'Aprender el idioma',
    'Fecha de la mudanza',
    'Cita a las diez',
    'Leer sobre la cultura de allá',
    'Call grandma',
    'Farewell party with friends',
    'Learn the language',
    'Say goodbye to the neighbors',
    '',
    '¡!',
  ],
}

/** Plurals, accents and capitals do not matter. */
const WRITING: Case[] = [
  ['VACUNAS de los PERROS', 'pets'],
  ['pasaje', 'travel'],
  ['PASAJES', 'travel'],
  ['Médico', 'health'],
  ['medico', 'health'],
  ['MÉDICOS', 'health'],
  ['Ginecólogas', 'health'],
  ['Veterinarias', 'pets'],
  ['Peces', 'pets'],
  ['Colchones', 'shopping'],
  ['Sofás', 'shopping'],
  ['Papeles', 'legal'],
  ['Leyes migratorias', 'legal'],
  ['Dólares', 'money'],
  ['Guardamuebles', 'shipping'],
  ['Llaves', 'home'],
  ['Gas', 'home'],
  ['Gases', 'home'],
  ['Taxes', 'money'],
  ['Boxes', 'shipping'],
  ['Puppies', 'pets'],
  ['Pharmacies nearby', 'health'],
  ['Utilities', 'home'],
  ['Shelves for the books', 'shopping'],
  ['Batteries', 'shopping'],
  ['Addresses', 'home'],
]

/** A known phrase is one thing and wins over the words inside it. */
const PHRASES: Case[] = [
  ['Pagar la cuenta de luz', 'home'],
  ['Cuentas de la luz', 'home'],
  ['Cuenta del agua', 'home'],
  ['Contador de luz', 'home'],
  ['Tarjeta SIM de allá', 'home'],
  ['Cambio de domicilio', 'home'],
  ['Seguro médico privado', 'health'],
  ['Seguro social', 'legal'],
  ['Contrato de trabajo', 'legal'],
  ['Comprobante de domicilio', 'legal'],
  ['Casa de cambio', 'money'],
  ['Caja de ahorro', 'money'],
  ['Declaración de la renta', 'money'],
  ['Liquidar la deuda', 'money'],
  ['Liquidar la tarjeta', 'money'],
  ['Donar sangre', 'health'],
  ['Traslado de muebles', 'shipping'],
  ['Presupuesto de la mudanza', 'shipping'],
  ['Papel higiénico', 'shopping'],
  ['Papel de regalo', 'shopping'],
  ['Gafas de sol', 'shopping'],
  ['Mercado de pulgas', 'selling'],
  ['Electric bill', 'home'],
  ['Birth certificate', 'legal'],
  ['Proof of address', 'legal'],
  ['Flea market', 'selling'],
  ['Toilet paper', 'shopping'],
  ['Pase de conducir', 'legal'],
  ['Transfer the utilities', 'home'],
  ['Forward the mail', 'home'],
  ['Mandar un mensaje a la vecina', 'other'],
  ['Cuenta regresiva para el viaje', 'travel'],
  ['Darse cuenta', 'other'],
  ['Enviar un correo al colegio', 'other'],
  ['Send an email to the school', 'other'],
]

/** Things of several topics: the one that comes first wins. */
const PRIORITY: Case[] = [
  // Mascotas › Salud
  ['Vacunas de los perros', 'pets'],
  ['Seguro médico para el gato', 'pets'],
  ['Pet health certificate', 'pets'],
  // Mascotas › the rest
  ['Pasaje del perro', 'pets'],
  ['Pet insurance', 'pets'],
  // Salud › Viaje, Casa
  ['Vacunas para el viaje', 'health'],
  ['Medicinas para el vuelo', 'health'],
  ['Travel vaccines', 'health'],
  ['Limpieza dental', 'health'],
  // Viaje › Envíos
  ['Enviar las maletas', 'travel'],
  ['Cajas y maletas', 'travel'],
  ['Suitcases and boxes', 'travel'],
  // Envíos › Legal, Compras
  ['Courier para los documentos', 'shipping'],
  ['Empacar los papeles', 'shipping'],
  ['Ship the documents by courier', 'shipping'],
  ['Wrap the dishes', 'shipping'],
  // Legal › Dinero
  ['Poder general para el banco', 'legal'],
  ['Pagar la visa con tarjeta', 'legal'],
  ['Notarize the bank documents', 'legal'],
  // Dinero › Casa
  ['Seguro de la casa', 'money'],
  ['Transferencia para el alquiler', 'money'],
  ['Home insurance', 'money'],
  // Casa › Compras
  ['Muebles para el departamento', 'home'],
  ['Cortinas para la casa nueva', 'home'],
  ['Furniture for the apartment', 'home'],
  // Getting rid of something wins over everything.
  ['Vender la casa', 'selling'],
  ['Vender los pasajes', 'selling'],
  ['Regalar las medicinas que sobran', 'selling'],
  ['Donate the dog bed', 'selling'],
  ['Sell the dog crate', 'selling'],
]

/** Generic verbs decide only when there is no thing. */
const VERBS_ALONE: Case[] = [
  ['Comprar', 'shopping'],
  ['Comprar cosas', 'shopping'],
  ['Comprar el carro allá', 'shopping'],
  ['Hacer las compras', 'shopping'],
  ['Buy stuff', 'shopping'],
  ['Enviar el carro', 'shipping'],
  ['Mandar las cosas', 'shipping'],
  ['Empacar', 'shipping'],
  ['Ship the car', 'shipping'],
  ['Cancelar el gimnasio', 'home'],
  ['Contratar una niñera', 'home'],
  ['Dar de baja la membresía', 'home'],
  ['Cancel the gym', 'home'],
  ['Hire a nanny', 'home'],
  // Two verbs: the same order as things.
  ['Comprar y enviar', 'shipping'],
  ['Comprar o cancelar', 'home'],
  // Sending what is bought is an Envío.
  ['Enviar los muebles', 'shipping'],
  ['Mandar la ropa de invierno', 'shipping'],
  ['Comprar y enviar el colchón', 'shipping'],
  ['Ship the furniture', 'shipping'],
  // «Mandar a…» is to have something done.
  ['Mandar a arreglar el sofá', 'shopping'],
  ['Mandar un mensaje a la vecina', 'other'],
  // Otherwise a thing beats a generic verb.
  ['Enviar los documentos', 'legal'],
  ['Mandar dinero', 'money'],
  ['Cancelar el seguro', 'money'],
  ['Contratar un abogado', 'legal'],
  ['Cancel the flight', 'travel'],
  ['Buy health insurance', 'health'],
]

/** Words that look like an entry, or that would become one by cutting the plural badly. */
const LOOK_ALIKES: Case[] = [
  ['Gastos del mes', 'money'],
  ['Comprar gasas', 'shopping'],
  ['Comprar carne', 'shopping'],
  ['Comprar botas de lluvia', 'shopping'],
  ['Comprar donas', 'shopping'],
  ['Comprar lentejas', 'shopping'],
  ['Ventilador para el cuarto', 'shopping'],
  ['Mesas para la terraza', 'shopping'],
  ['Leer cuentos a los niños', 'other'],
  ['Ordenar los cajones', 'other'],
  ['Abrir las ventanas', 'other'],
  ['Notas del colegio', 'other'],
  ['Vacaciones en la playa', 'other'],
  ['Visitar el museo', 'other'],
  ['Planes para el fin de semana', 'other'],
  ['Redes sociales', 'other'],
  ['Los lunes', 'other'],
  ['Mover los muebles de lugar', 'shopping'],
  ['Taxes for the year', 'money'],
  ['Boxing class', 'other'],
  ['Clean the carpet', 'home'],
  ['Carpool to school', 'other'],
  ['Petition for the park', 'other'],
  ['Cardio class', 'other'],
  ['Wine glasses for the party', 'other'],
]

const byTopic: Case[] = Object.entries(BY_TOPIC).flatMap(([topic, titles]) =>
  titles.map((title): Case => [title, topic as TopicId]),
)

describe('classify', () => {
  it.each(SPEC)('follows the spec: «%s» → %s', (title, topic) => {
    expect(classify(title)).toBe(topic)
  })

  it.each(byTopic)('«%s» → %s', (title, topic) => {
    expect(classify(title)).toBe(topic)
  })

  it.each(WRITING)('does not mind plurals, accents or capitals: «%s» → %s', (title, topic) => {
    expect(classify(title)).toBe(topic)
  })

  it.each(PHRASES)('takes a phrase as one thing: «%s» → %s', (title, topic) => {
    expect(classify(title)).toBe(topic)
  })

  it.each(PRIORITY)('lets the topic with more priority win: «%s» → %s', (title, topic) => {
    expect(classify(title)).toBe(topic)
  })

  it.each(VERBS_ALONE)('uses a generic verb only when nothing else: «%s» → %s', (title, topic) => {
    expect(classify(title)).toBe(topic)
  })

  it.each(LOOK_ALIKES)('does not take a look-alike for an entry: «%s» → %s', (title, topic) => {
    expect(classify(title)).toBe(topic)
  })

  it('has well over 150 titles besides the spec, in every topic', () => {
    const tables = [byTopic, WRITING, PHRASES, PRIORITY, VERBS_ALONE, LOOK_ALIKES]
    expect(tables.flat().length).toBeGreaterThanOrEqual(150)
    for (const titles of Object.values(BY_TOPIC)) expect(titles.length).toBeGreaterThanOrEqual(14)
  })
})

describe('singularForms', () => {
  it.each([
    ['perros', ['perros', 'perro']],
    ['pasajes', ['pasajes', 'pasaje']],
    ['papeles', ['papeles', 'papele', 'papel']],
    ['colchones', ['colchones', 'colchone', 'colchon']],
    ['meses', ['meses', 'mese', 'mes']],
    ['leyes', ['leyes', 'leye', 'ley']],
    ['luces', ['luces', 'luce', 'luz']],
    ['boxes', ['boxes', 'boxe', 'box']],
    ['dishes', ['dishes', 'dishe', 'dish']],
    ['babies', ['babies', 'babie', 'baby']],
    ['shelves', ['shelves', 'shelve', 'shelf', 'shelfe']],
    ['cortes', ['cortes', 'corte']],
    ['gasas', ['gasas', 'gasa']],
    ['mesas', ['mesas', 'mesa']],
    ['gas', ['gas']],
    ['mes', ['mes']],
    ['perro', ['perro']],
  ])('reads «%s» as %j', (word, forms) => {
    expect(singularForms(word)).toEqual(forms)
  })
})

describe('the dictionary', () => {
  const lists: [string, string][] = [
    ['selling', SELLING],
    ...THING_TOPICS.map((topic): [string, string] => [topic, THINGS[topic]]),
    ...VERB_TOPICS.map((topic): [string, string] => [`verb ${topic}`, VERBS[topic]]),
    ['neutral', NEUTRAL],
  ]
  const entries = lists.flatMap(([list, text]) =>
    dictionaryEntries(text).map((entry) => ({ list, entry, key: entryKey(entry) })),
  )
  const small = dictionaryEntries(SMALL_WORDS)
  const words = new Set(entries.flatMap(({ key }) => key.split(' ')))

  /** Words that end in «s» without being a plural, or that stay plural on purpose. */
  const ENDS_IN_S = new Set([
    'vendemos',
    'deshacernos',
    'lens',
    'gas',
    'antipulgas',
    'guardamuebles',
    'lavarropas',
    'lavavajillas',
    'lavaplatos',
    'microondas',
    'paraguas',
    'portabebes',
    'sacaleches',
    'rabies',
    'customs',
    'clothes',
    'eyeglasses',
    'sunglasses',
    // «mover» is a Spanish verb («mover el dinero»).
    'movers',
  ])

  it('writes every entry as plainText gives it', () => {
    const written = [...entries.map(({ entry }) => entry), ...small]
    expect(written.filter((entry) => plainText(entry) !== entry)).toEqual([])
  })

  it('puts each word and phrase in one place only', () => {
    const seen = new Map<string, string>()
    const repeated: string[] = []
    for (const { list, entry, key } of entries) {
      const before = seen.get(key)
      if (before) repeated.push(`«${entry}» in ${before} and ${list}`)
      seen.set(key, list)
    }
    expect(repeated).toEqual([])
  })

  it('never has a small word as an entry, and phrases of 2 to 4 words', () => {
    expect(entries.filter(({ entry }) => small.includes(entry))).toEqual([])
    expect(entries.filter(({ key }) => key === '')).toEqual([])
    const long = entries.filter(({ key }) => key.split(' ').length > 4)
    expect(long).toEqual([])
  })

  it('writes every word in singular', () => {
    const plural = [...words].filter(
      (word) => word.endsWith('s') && !word.endsWith('ss') && !ENDS_IN_S.has(word),
    )
    expect(plural).toEqual([])
    // A word that is the plural of another one would hide it: «pulgas» would no longer find «pulga».
    const hiding = [...words].filter((word) =>
      singularForms(word)
        .slice(1)
        .some((form) => words.has(form)),
    )
    expect(hiding).toEqual([])
  })

  it('knows plenty of things of every topic', () => {
    for (const topic of THING_TOPICS) {
      expect(dictionaryEntries(THINGS[topic]).length).toBeGreaterThanOrEqual(40)
    }
  })
})
