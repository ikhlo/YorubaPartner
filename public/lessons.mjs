export const LESSONS = [
  {
    id: 'intro',
    title: 'Faire connaissance',
    description: 'Salue ton partenaire, présente-toi et parle de ta famille.',
    opening: {yo: 'Orúkọ mi ni Folashade. Báwo ni?', fr: 'Je m’appelle Folashade. Comment vas-tu ?'},
    context: 'Une première rencontre. Salue la personne et fais connaissance en parlant du prénom, de l’âge et de la famille.'
  },
  {
    id: 'tastes',
    title: 'Parler de ses goûts',
    description: 'Discute musique et cuisine à partir du cours du 16 novembre.',
    opening: {yo: 'Ṣé o fẹ́ràn orin?', fr: 'Est-ce que tu aimes la musique ?'},
    context: 'Deux personnes discutent de leurs goûts. Suis les préférences indiquées, par exemple le genre de musique ou l’artiste cité. Expressions du cours : « Ṣé o fẹ́ràn orin? », « Mo fẹ́ràn láti gbọ́ orin Tiakola. », « Mo fẹ́ràn ẹja ju ẹran lọ. »'
  },
  {
    id: 'conflict',
    title: 'Réagir à un reproche',
    description: 'Pose une limite ou excuse-toi avec les mots du 24 novembre.',
    opening: {yo: 'O ń purọ́!', fr: 'Tu mens !'},
    context: 'Un échange tendu où chacun peut poser une limite, s’expliquer ou s’excuser. Accueille la réponse et laisse le ton s’apaiser. Expressions du cours : « Má ṣe bá mi sọ̀rọ̀ bẹ́ẹ̀. », « Má bínú. », « Mi ò ní ṣe bẹ́ẹ̀ mọ́. »'
  },
  {
    id: 'family-call',
    title: 'Appeler sa famille',
    description: 'Prends des nouvelles d’un proche et donne des nouvelles de chez toi.',
    opening: {yo: 'Ṣé ara rẹ yá?', fr: 'Est-ce que tu vas bien ?'},
    context: 'Tu appelles un membre de ta famille pour prendre de ses nouvelles. Rebondis sur ce que la personne dit de sa journée ou de ses proches et respecte les liens de parenté qu’elle nomme. Expressions du cours : « Ṣé ara rẹ yá? », « Báwo ni inú rẹ ṣe rí? »'
  },
  {
    id: 'meal',
    title: 'Choisir un plat',
    description: 'À table, dis quel plat tu préfères et compare les deux choix.',
    opening: {yo: 'Ẹja tàbí ẹran, èwo ni o fẹ́ràn?', fr: 'Poisson ou viande, lequel préfères-tu ?'},
    context: 'Vous choisissez quoi manger ensemble. Propose deux options, demande une préférence et poursuis à partir du plat cité. Expressions du cours : « Èwo ni o fẹ́ràn? », « Mo fẹ́ràn ẹja ju ẹran lọ. »'
  },
  {
    id: 'tired-friend',
    title: 'Réconforter un proche',
    description: 'Un proche te dit qu’il est fatigué. Réagis et demande ce qui s’est passé.',
    opening: {yo: 'Ó rẹ̀ mí.', fr: 'Je suis fatigué.'},
    context: 'Tu confies à un proche que tu es fatigué. S’il te demande ce qui s’est passé, évoque une cause quotidienne simple, puis propose une courte relance liée à sa réponse. Expressions du cours : « Ó rẹ̀ mí. », « Pẹ̀lẹ́. », « Kí ló ṣẹlẹ̀? », « Báwo ni inú rẹ ṣe rí? »'
  },
  {
    id: 'vocabulary-review',
    title: 'Reprendre mes mots',
    description: 'Réemploie des mots de tes bilans dans une conversation guidée.',
    opening: {yo: 'Báwo ni?', fr: 'Comment vas-tu ?'},
    context: 'Aide la personne à réemployer les mots de sa liste dans une conversation. Choisis un mot à travailler à la fois et pose une question concrète dont la réponse permet de l’utiliser sans le révéler. Si la personne l’a réemployé, passe à un autre mot de la liste. En cas de difficulté, donne un indice simple avant de proposer un autre mot.'
  }
];

export function getLesson(id) {
  return LESSONS.find(lesson => lesson.id === id);
}
