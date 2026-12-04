<?php

namespace PayPlug\tests\models\classes\Translation;

/**
 * @group unit
 * @group class
 * @group translation_class
 */
class applePayDomainAssociationTranslationsTest extends BaseTranslation
{
    const KEY = 'paymentmethods.applepay.domain_association.public_access';

    const EN = 'Apple must be able to reach this file publicly. It will not work if access is blocked (firewall, IP filtering, password, maintenance).';

    public function setUp(): void
    {
        parent::setUp();

        $this->class->shouldReceive('l')
            ->andReturnUsing(function ($string) {
                return $string;
            });
    }

    public function testThePublicAccessMentionIsDeclared()
    {
        $this->assertSame(
            self::KEY,
            $this->class->getPaymentMethodsTranslations()['applepay']['domain_association']['public_access']
        );
    }

    public function localeProvider()
    {
        yield 'fr' => ['fr', 'Apple doit pouvoir accéder publiquement à ce fichier. Il ne fonctionnera pas si l\'accès est bloqué (pare-feu, filtrage IP, mot de passe, maintenance).'];

        yield 'en' => ['en', self::EN];

        yield 'it' => ['it', 'Apple deve poter accedere pubblicamente a questo file. Non funzionerà se l\'accesso è bloccato (firewall, filtro IP, password, manutenzione).'];

        foreach (['gb', 'de', 'es', 'nl', 'pt'] as $locale) {
            yield $locale => [$locale, self::EN];
        }
    }

    /**
     * @dataProvider localeProvider
     *
     * @param string $locale
     * @param string $expected
     */
    public function testEveryLocaleTranslatesThePublicAccessMention($locale, $expected)
    {
        $_MODULE = [];

        include dirname(__FILE__) . '/../../../../translations/' . $locale . '.php';

        $module_key = '<{payplug}prestashop>translation_' . md5(self::KEY);
        $this->assertArrayHasKey($module_key, $_MODULE, $locale);
        $this->assertSame($expected, $_MODULE[$module_key], $locale);
    }

    public function testTheTranslationCsvHasThePublicAccessMention()
    {
        $rows = file(dirname(__FILE__) . '/../../../../dev/dist/payplug/translations.csv', FILE_IGNORE_NEW_LINES);
        $prefix = '<{payplug}prestashop>translation_' . md5(self::KEY) . ';' . self::KEY . ';';
        $matches = array_values(array_filter($rows, function ($row) use ($prefix) {
            return 0 === strpos($row, $prefix);
        }));

        $this->assertCount(1, $matches);
        $columns = str_getcsv($matches[0], ';');
        $this->assertSame(
            [
                '<{payplug}prestashop>translation_' . md5(self::KEY),
                self::KEY,
                '',
                'Apple doit pouvoir accéder publiquement à ce fichier. Il ne fonctionnera pas si l\'accès est bloqué (pare-feu, filtrage IP, mot de passe, maintenance).',
                self::EN,
                self::EN,
                'Apple deve poter accedere pubblicamente a questo file. Non funzionerà se l\'accesso è bloccato (firewall, filtro IP, password, manutenzione).',
                self::EN,
                self::EN,
                self::EN,
            ],
            $columns
        );
    }
}
