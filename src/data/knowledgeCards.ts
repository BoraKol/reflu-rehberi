import type { KnowledgeCard } from '../types/reflux';

export const KNOWLEDGE_CARDS: KnowledgeCard[] = [
  {
    id: 'sessiz-reflu-nedir',
    category: 'Sessiz Reflü',
    title: 'Mide yanması olmadan reflü olabilir mi? (Sessiz Reflü)',
    shortSummary:
      'Sessiz reflü, mide içeriğinin göğüste belirgin bir yanma yapmadan doğrudan boğaz ve ses tellerine ulaşmasıyla ortaya çıkar. Yemek borusu asite karşı daha dayanıklıyken, boğaz dokusu çok daha hassastır.',
    dailyApplication:
      'Sürekli boğaz temizleme, sabah ses kısıklığı, geniz akıntısı veya boğazda yumru hissi yaşıyorsanız ancak "midem yanmıyor" diyorsanız bu belirtileri günlüğünüze kaydedin. Akşam geç yemek ve asitli içeceklerle ilişkisini takip edip doktorunuzla paylaşın.',
    references: [],
  },
  {
    id: 'pepsin-aktivasyonu',
    category: 'Sessiz Reflü',
    title: 'Asitli yiyecek ve içecekler boğazı neden etkiler?',
    shortSummary:
      'Mideden yukarı çıkan sindirim salgıları boğaz dokusunda hassasiyet oluşturabilir. Gün içinde tüketilen yüksek asitli içecekler veya soslar (limon, sirke, gazlı içecek, domates salçası) bu hassasiyeti doğrudan boğazda yeniden tetikleyebilir.',
    dailyApplication:
      'Boğaz belirtilerinizin arttığı dönemlerde sadece yağlı yemekleri değil; limonlu soda, sirke, turşu, nar ekşisi ve yoğun salçalı sosları geçici olarak azaltıp 2 hafta boyunca değişimi gözlemleyin.',
    references: [],
  },
  {
    id: 'yasak-listesi-yerine-kisisel-kanit',
    category: 'Beslenme Mekaniği',
    title: 'Neden herkese aynı "yasak besin listesi" uymaz?',
    shortSummary:
      'Herkese istisnasız uzun yasak listeleri uygulamak yerine, yaygın tetikleyicilerin sizde gerçekten belirti yapıp yapmadığını gözlemlemek çok daha sağlıklıdır. Bir kişide yanma yapan çay veya yoğurt, başka birinde hiçbir rahatsızlık vermeyebilir.',
    dailyApplication:
      'Gereksiz yere her besini kesmek yerine, şüphelendiğiniz yiyeceği en az 3 farklı günde kayıt altına alın. Kendi kayıtlarınızda sık tekrar eden belirti görüyorsanız o gıdayı azaltmayı veya saatini değiştirmeyi deneyin.',
    references: [],
  },
  {
    id: 'yag-ve-les-mekanizmasi',
    category: 'Beslenme Mekaniği',
    title: 'Yağlı yemekler, çikolata ve nane reflüyü nasıl artırır?',
    shortSummary:
      'Mide ile yemek borusu arasındaki kapak tek yönlü bir engel gibi çalışır. Kızartmalar ve yağlı hamur işleri midenin boşalmasını geciktirirken; çikolata, kafein, alkol ve nane/mentol bu kapağın gevşemesini kolaylaştırabilir.',
    dailyApplication:
      'Rahatsızlık anında "mideyi rahatlatsın" diye nane-limon çayı veya mentollü şeker tüketmek bazen belirtiyi uzatabilir. Bunun yerine ılık papatya, rezene çayı veya yudum yudum sade su daha hafif seçeneklerdir.',
    references: [],
  },
  {
    id: 'uc-saat-ve-sol-taraf',
    category: 'Uyku & Duruş',
    title: 'Neden yemekten sonra en az 3 saat beklemek ve sol tarafa yatmak gerekir?',
    shortSummary:
      'Dik otururken yerçekimi mide içeriğini aşağıda tutar; mide doluyken uzanıldığında bu koruma azalır. Midenin doğal şekli gereği sol yana yattığınızda yemek borusu girişi mide içeriğinin üstünde kalır; sağ yana yattığınızda ise yukarı kaçış kolaylaşır.',
    dailyApplication:
      'Akşam yemeğini yatmadan en az 3 saat önce (boğaz belirtileriniz yoğunsa 4 saat önce) bitirmeyi hedefleyin. Gece rahatsızlık yaşıyorsanız yatak başını hafifçe yükseltmek ve sol yana yatmak rahatlık sağlayabilir.',
    references: [],
  },
  {
    id: 'kirmizi-bayraklar',
    category: 'Doktora Ne Zaman?',
    title: 'Önemli Belirtiler: Beklenmemesi gereken durumlar',
    isRedFlagCard: true,
    shortSummary:
      'Reflü çoğunlukla günlük alışkanlıklar ve hekim desteğiyle yönetilebilir. Ancak bazı belirtiler basit reflü ile açıklanamaz ve gecikmeden doktor değerlendirmesi gerektirir: yutma güçlüğü veya lokmanın takılması, ağrılı yutma, istemsiz kilo kaybı, kanlı veya kahve telvesi görünümünde kusma, siyah dışkı, geçmeyen kusma ve şiddetli göğüs ağrısı.',
    dailyApplication:
      'Göğüste baskı/sıkışma tarzı ağrı, kol/çene/sırta yayılım veya nefes darlığı varsa bunu reflü sanarak beklemeyin — acil sağlık yardımı (112) alın. Yutma güçlüğü, kilo kaybı veya kanama şüphesinde vakit kaybetmeden bir hekime başvurun.',
    references: [],
  },
  {
    id: 'doktor-randevusuna-hazirlik',
    category: 'Doktora Ne Zaman?',
    title: 'Doktor randevusuna giderken hangi notlar en çok işe yarar?',
    shortSummary:
      'Muayenede "bazen midem yanıyor" veya "boğazım gıcıklanıyor" gibi genel ifadeler yerine; belirtilerin haftada kaç gün tekrarladığı, gece uykusunu bölüp bölmediği ve son yemek–uyku aralığınız doktorunuzun tabloyu çok daha net görmesini sağlar.',
    dailyApplication:
      'Randevunuzdan önce en az 1–2 hafta boyunca öğün saatlerinizi ve belirtilerinizi kaydedin. Uygulamadaki "Doktor Raporu" bölümünden tek sayfalık özeti yazdırarak veya PDF olarak yanınıza alın.',
    references: [],
  },
];
