<?php

namespace PayPlug\tests\models\classes\Oney;

use PayPlug\src\models\classes\Oney\OneyBusinessCodes;
use PHPUnit\Framework\TestCase;

/**
 * @group unit
 * @group class
 * @group oney_business_codes_class
 */
final class OneyBusinessCodesTest extends TestCase
{
    const RAW_CODES = [
        'x3_with_fees' => 'W3135',
        'x4_with_fees' => 'W4144',
        'x3_without_fees' => 'DLN04',
        'x4_without_fees' => 'DLN05',
    ];

    public function testToListReturnsAllCodesChargedAndFree()
    {
        $codes = OneyBusinessCodes::fromArray(self::RAW_CODES);

        $this->assertSame(
            ['W3135', 'W4144', 'DLN04', 'DLN05'],
            $codes->toList()
        );
    }

    public function testToListOmitsMissingCodes()
    {
        $codes = OneyBusinessCodes::fromArray([
            'x3_with_fees' => 'W3135',
            'x4_with_fees' => 'W4144',
        ]);

        $this->assertSame(['W3135', 'W4144'], $codes->toList());
    }

    public function feeModeProvider()
    {
        return [
            'with fees' => [true, ['W3135', 'W4144']],
            'without fees' => [false, ['DLN04', 'DLN05']],
        ];
    }

    /**
     * @dataProvider feeModeProvider
     *
     * @param bool $withFees
     * @param string[] $expected
     */
    public function testToListForFeesReturnsOnlyTheCodesOfTheMode($withFees, $expected)
    {
        $codes = OneyBusinessCodes::fromArray(self::RAW_CODES);

        $this->assertSame($expected, $codes->toListForFees($withFees));
    }

    public function testToListForFeesOmitsAMissingCodeOfTheMode()
    {
        $codes = OneyBusinessCodes::fromArray([
            'x3_with_fees' => 'W3135',
            'x3_without_fees' => 'DLN04',
            'x4_without_fees' => 'DLN05',
        ]);

        $this->assertSame(['W3135'], $codes->toListForFees(true));
    }

    public function testToListForFeesKeepsTheX4CodeWhenTheX3CodeOfTheModeIsMissing()
    {
        $codes = OneyBusinessCodes::fromArray([
            'x4_without_fees' => 'DLN05',
        ]);

        $this->assertSame(['DLN05'], $codes->toListForFees(false));
    }

    public function testToListForFeesIsEmptyWhenTheModeHasNoCodeEvenIfTheOtherModeHasSome()
    {
        $codes = OneyBusinessCodes::fromArray([
            'x3_with_fees' => 'W3135',
            'x4_with_fees' => 'W4144',
        ]);

        $this->assertSame([], $codes->toListForFees(false));
    }

    public function testToListForFeesIsEmptyWithoutAnyCode()
    {
        $codes = OneyBusinessCodes::fromArray([]);

        $this->assertSame([], $codes->toListForFees(true));
        $this->assertSame([], $codes->toListForFees(false));
    }

    public function testGetReturnsSingleCodeForOperationAndFeeMode()
    {
        $codes = OneyBusinessCodes::fromArray(self::RAW_CODES);

        $this->assertSame('W3135', $codes->get('x3', true));
        $this->assertSame('DLN04', $codes->get('x3', false));
        $this->assertSame('W4144', $codes->get('x4', true));
        $this->assertSame('DLN05', $codes->get('x4', false));
    }

    public function testGetReturnsNullForUnknownOperation()
    {
        $codes = OneyBusinessCodes::fromArray(self::RAW_CODES);

        $this->assertNull($codes->get('x5', true));
    }

    public function testGetReturnsNullWhenCodeMissing()
    {
        $codes = OneyBusinessCodes::fromArray([
            'x3_with_fees' => 'W3135',
        ]);

        $this->assertNull($codes->get('x4', true));
    }

    public function testFromArrayIgnoresEmptyStringCodes()
    {
        $codes = OneyBusinessCodes::fromArray([
            'x3_with_fees' => '',
            'x4_with_fees' => 'W4144',
        ]);

        $this->assertSame(['W4144'], $codes->toList());
        $this->assertNull($codes->get('x3', true));
    }
}
